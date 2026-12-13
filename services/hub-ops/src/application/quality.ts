import { FRAGILITIES, type HubContract } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { ItemDispatched, ItemPacked, QCFailed, QCPassed, rfc3339 } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Caller } from '@kalakar/permissions';
import { ruleInForceOrNone } from '@kalakar/rules';
import { HubError } from '../domain/errors.js';
import { PACKING_SPEC, checklistOf, checklistSet } from '../domain/standards.js';
import { FORM, type HubDeps } from './deps.js';
import { desk, hubPieces, raise, text } from './shared.js';

const INT_MAX = 2_147_483_647;
/** Nothing was found: the verdict restated, since DM-09 wants a reason on a pass too. */
const PASSED = 'QC.PASSED';
/** A picture that no longer counts as evidence. */
const NOT_EVIDENCE = ['rejected', 'withdrawn', 'erased'];
/** A parcel that can still take what is being handed over. */
const PARCEL_OPEN = ['label_generated', 'handed_over', 'in_transit'];

const whole = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= INT_MAX;

/**
 * Inspection, packing and dispatch (tasks 2.11, 2.12, 2.14; DM-09 §05–§07, §11). An inspection is one
 * finished row, judged against the version of the craft's checklist in force and pinned to it. The
 * verdict follows from what was found, so it can never be softer than its own evidence.
 */
export function quality(deps: HubDeps): Pick<HubContract, 'inspect' | 'pack' | 'dispatch'> {
  const { pool, now, pieceFor, alone, view, audited, intakeOf } = desk(deps);

  /** The photograph must be a finding's picture of this piece, still evidence. */
  const checkPhoto = async (caller: Caller, asset: string, pieceId: string) => {
    let media;
    try {
      media = deps.media();
    } catch {
      throw new HubError('HUB.PICTURES_OFF');
    }
    const picture = await media.viewAsset(caller, asset);
    if (
      picture.usage !== 'qc_finding' ||
      picture.subjectId !== pieceId ||
      NOT_EVIDENCE.includes(picture.state)
    ) {
      throw new HubError('HUB.PHOTO_NOT_OF_PIECE');
    }
  };

  return {
    async inspect(caller, input) {
      const { piece, pieceId, authority } = await pieceFor(
        caller,
        input.piece,
        'hub.qc.verdict.record',
      );
      if (
        !isUuidV7(input.attempt) ||
        (input.photo !== null && !isDisplayId('asset', input.photo))
      ) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      const at = now();
      const rule = await ruleInForceOrNone(pool, checklistSet(piece.craft), at);
      if (rule === undefined) throw new HubError('HUB.NO_CHECKLIST');
      const checklist = checklistOf(rule.body);
      const items = checklist.items.map(({ item }) => item);
      const walked = new Set(input.itemsChecked);
      const findings = input.findings.map((finding) => ({
        ...finding,
        note: finding.note === null ? null : text(finding.note, 500),
        meaning: checklist.findings.find(({ code }) => code === finding.code),
      }));
      if (
        walked.size === 0 ||
        walked.size !== input.itemsChecked.length ||
        [...walked].some((item) => !items.includes(item)) ||
        findings.some(({ item, meaning }) => !walked.has(item) || meaning === undefined) ||
        new Set(findings.map(({ item, code }) => `${item} ${code}`)).size !== findings.length
      ) {
        throw new HubError('HUB.BAD_INSPECTION');
      }
      // DM-09 §06: a conclusion is never asked for beside its evidence, so they cannot disagree.
      const worst =
        findings.find(({ meaning }) => meaning?.severity === 'major') ?? findings[0] ?? null;
      const verdict =
        worst === null
          ? 'passed'
          : worst.meaning?.severity === 'major'
            ? 'failed_major'
            : 'failed_minor';
      // A pass says every item was walked; a failure may stop where it failed.
      if (verdict === 'passed' && walked.size !== items.length) {
        throw new HubError('HUB.CHECKLIST_NOT_WALKED');
      }
      if (verdict === 'failed_major' && input.photo === null) {
        throw new HubError('HUB.MAJOR_NEEDS_PHOTO');
      }
      if (input.photo !== null) await checkPhoto(caller, input.photo, pieceId);
      const reason = worst?.code ?? PASSED;
      const ref = toDisplayId('qc', input.attempt as Id<'qc'>);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, pieceId);
        const intake = await intakeOf(tx, pieceId);
        const [held] = intake === undefined ? [] : await hubPieces(tx, [intake]);
        if (intake === undefined || held === undefined) throw new HubError('HUB.NOT_RECEIVED');
        if (held.attempts.some(({ attempt }) => attempt === input.attempt)) return;
        // Passed or rejected is settled: another look could only be a search for another answer.
        const last = held.attempts.at(-1);
        if (last !== undefined && last.verdict !== 'failed_minor') {
          throw new HubError('HUB.QC_SETTLED');
        }
        const attemptNo = (last?.attemptNo ?? 0) + 1;
        await tx.query(
          `INSERT INTO app.qc_attempt (qc_attempt_id, piece_id, qc_ref, attempt_no, hub_id, craft_id,
             checklist_rule_version_id, verdict, verdict_reason, items_checked, inspector,
             photo_asset_id, inspected_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            input.attempt,
            pieceId,
            ref,
            attemptNo,
            intake.hub_id,
            fromDisplayId('craft', piece.craft),
            rule.ruleVersionId,
            verdict,
            reason,
            walked.size,
            caller.actor,
            input.photo === null ? null : fromDisplayId('asset', input.photo),
            at,
          ],
        );
        for (const finding of findings) {
          const { rowCount } = await tx.query(
            `INSERT INTO app.qc_finding (qc_finding_id, piece_id, qc_attempt_id,
               qc_finding_code_id, checklist_item, note)
             SELECT $1, $2, $3, qc_finding_code_id, $5, $6 FROM app.qc_finding_code WHERE code = $4`,
            [newUuidV7(), pieceId, input.attempt, finding.code, finding.item, finding.note],
          );
          // A finding never goes missing quietly: the checklist named a code nothing defines.
          if (rowCount !== 1) throw new HubError('HUB.CODE_UNKNOWN');
        }
        const payload = {
          piece_ref: input.piece,
          qc_ref: ref,
          attempt_no: attemptNo,
          craft_ref: piece.craft,
          checklist_version: `${rule.ruleSet}@${String(rule.versionNo)}`,
          items_checked: walked.size,
          inspector: caller.actor,
          inspected_at: rfc3339(at),
          reason_code: reason,
        };
        const said = { aggregateId: input.piece, context: authority.context, occurredAt: at };
        await writeOutbox(
          tx,
          FORM,
          QCPassed.topic,
          verdict === 'passed'
            ? QCPassed.create({ ...said, payload })
            : QCFailed.create({
                ...said,
                payload: {
                  ...payload,
                  verdict,
                  findings: findings.map(({ code, item, meaning }) => ({
                    code,
                    severity: meaning?.severity ?? 'minor',
                    item,
                  })),
                  photo_ref: input.photo,
                },
              }),
        );
        await audited(tx, authority, ['hub_item', input.piece], 'inspected', {
          kind: 'create',
          after: { attempt_no: attemptNo.toString(), verdict, reason_code: reason },
        });
        if (verdict === 'failed_major') {
          await raise(tx, authority, {
            hub: intake.hub_id,
            kind: 'qc_major_failure',
            subjectKind: 'piece',
            subject: input.piece,
            detail: worst?.meaning?.label ?? reason,
            owner: caller.actor,
            at,
          });
        }
      });
      return view(pieceId);
    },

    async pack(caller, input) {
      const { pieceId, authority } = await pieceFor(caller, input.piece, 'hub.pack');
      const { length, width, height } = input.dimensionsMm;
      if (
        !isUuidV7(input.packing) ||
        !FRAGILITIES.includes(input.fragility) ||
        ![length, width, height, input.grossWeightG].every(whole)
      ) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      const at = now();
      const spec = await ruleInForceOrNone(pool, PACKING_SPEC, at);
      if (spec === undefined) throw new HubError('HUB.NO_PACKING_SPEC');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, pieceId);
        const intake = await intakeOf(tx, pieceId);
        const [held] = intake === undefined ? [] : await hubPieces(tx, [intake]);
        if (intake === undefined || held === undefined) throw new HubError('HUB.NOT_RECEIVED');
        const { rows } = await tx.query<{ id: string }>(
          'SELECT packing_record_id AS id FROM app.packing_record WHERE piece_id = $1',
          [pieceId],
        );
        if (rows[0] !== undefined) {
          if (rows[0].id === input.packing) return;
          throw new HubError('HUB.PACKED_ALREADY');
        }
        if (held.attempts.at(-1)?.verdict !== 'passed') throw new HubError('HUB.NOT_PASSED');
        if (intake.zone === 'quarantine') throw new HubError('HUB.IN_QUARANTINE');
        await tx.query(
          `INSERT INTO app.packing_record (packing_record_id, piece_id, piece_ref, hub_id,
             fragility_class, spec_rule_version_id, gross_weight_g, length_mm, width_mm, height_mm,
             packed_by, packed_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            input.packing,
            pieceId,
            input.piece,
            intake.hub_id,
            input.fragility,
            spec.ruleVersionId,
            input.grossWeightG,
            length,
            width,
            height,
            caller.actor,
            at,
          ],
        );
        const version = `${spec.ruleSet}@${String(spec.versionNo)}`;
        await writeOutbox(
          tx,
          FORM,
          ItemPacked.topic,
          ItemPacked.create({
            aggregateId: input.piece,
            context: authority.context,
            occurredAt: at,
            payload: {
              piece_ref: input.piece,
              hub_ref: intake.hub_id,
              order_ref: null,
              fragility_class: input.fragility,
              spec_version: version,
              gross_weight_g: input.grossWeightG,
              length_mm: length,
              width_mm: width,
              height_mm: height,
              packed_at: rfc3339(at),
            },
          }),
        );
        await audited(tx, authority, ['hub_item', input.piece], 'packed', {
          kind: 'create',
          after: {
            fragility: input.fragility,
            spec_version: version,
            gross_weight_g: input.grossWeightG.toString(),
          },
        });
      });
      return view(pieceId);
    },

    async dispatch(caller, input) {
      const { pieceId, authority } = await pieceFor(caller, input.piece, 'hub.dispatch');
      if (!isUuidV7(input.dispatch)) throw new HubError('HUB.BAD_ENTRY');
      const handedOverTo = text(input.handedOverTo, 200);
      const { parcel } = input;
      if (parcel !== null) {
        // Half a carrier's reference names nothing, and one Logistics never made names nobody.
        const found = (await deps.parcels().findParcel(caller, parcel.awb)).find(
          ({ courier }) => courier === parcel.courier,
        );
        if (found === undefined || !PARCEL_OPEN.includes(found.status)) {
          throw new HubError('HUB.UNKNOWN_PARCEL');
        }
      }
      const awb = parcel?.awb.trim().toUpperCase() ?? null;
      const at = now();
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await alone(tx, pieceId);
        const { rows } = await tx.query<{ hub: string; packing: string; sent: string | null }>(
          `SELECT p.hub_id AS hub, p.packing_record_id AS packing, d.dispatch_record_id AS sent
             FROM app.packing_record p LEFT JOIN app.dispatch_record d USING (packing_record_id)
            WHERE p.piece_id = $1`,
          [pieceId],
        );
        const [box] = rows;
        if (box === undefined) throw new HubError('HUB.NOT_PACKED');
        if (box.sent !== null) {
          if (box.sent === input.dispatch) return;
          throw new HubError('HUB.GONE');
        }
        await tx.query(
          `INSERT INTO app.dispatch_record (dispatch_record_id, piece_id, piece_ref,
             packing_record_id, hub_id, consignment_awb, courier_code, handed_over_to,
             dispatched_by, dispatched_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            input.dispatch,
            pieceId,
            input.piece,
            box.packing,
            box.hub,
            awb,
            parcel?.courier ?? null,
            handedOverTo,
            caller.actor,
            at,
          ],
        );
        await writeOutbox(
          tx,
          FORM,
          ItemDispatched.topic,
          ItemDispatched.create({
            aggregateId: input.piece,
            context: authority.context,
            occurredAt: at,
            payload: {
              piece_ref: input.piece,
              hub_ref: box.hub,
              courier_code: parcel?.courier ?? null,
              awb,
              dispatched_at: rfc3339(at),
            },
          }),
        );
        await audited(tx, authority, ['hub_item', input.piece], 'dispatched', {
          kind: 'create',
          after: { courier: parcel?.courier ?? null, awb_id: awb },
        });
      });
      return view(pieceId);
    },
  };
}
