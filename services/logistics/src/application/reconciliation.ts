import {
  FREIGHT_KINDS,
  LINE_PROBLEMS,
  type DiscrepancyView,
  type LogisticsContract,
  type RaisedDiscrepancy,
} from '@kalakar/contracts';
import { constraintOf, transaction, type Tx } from '@kalakar/db';
import { BatchReconciled, DiscrepancyRaised, rfc3339 } from '@kalakar/events';
import { isDisplayId, isUuidV7 } from '@kalakar/ids';
import { INR, allocate, fromMinor } from '@kalakar/money';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { LogisticsError } from '../domain/errors.js';
import { FORM, type LogisticsDeps } from './deps.js';
import {
  codesFor,
  desk,
  discrepancyOut,
  fromDiscrepancy,
  lineRefs,
  linesOf,
  move,
  text,
  type BatchRow,
  type DiscrepancyRow,
} from './shared.js';

const PAISE = /^[1-9][0-9]{0,14}$/;
const MOST = 500;

interface Raising extends RaisedDiscrepancy {
  readonly kind: DiscrepancyView['kind'];
  readonly line: string | null;
  /** The line's piece, or what was found. */
  readonly found: string;
}

/**
 * What arrived, against what was signed for (task 2.02, DM-08 §05–§07). Each line is checked once, a
 * disagreement stays open until a second person settles it, and a batch cannot be reconciled over an
 * open one. Closing spreads the freight over the lines, to the last paisa.
 */
export function reconciliation(
  deps: LogisticsDeps,
): Pick<
  LogisticsContract,
  | 'checkLine'
  | 'recordUnexpected'
  | 'settleDiscrepancy'
  | 'openDiscrepancies'
  | 'completeReconciliation'
  | 'recordFreight'
  | 'removeFreight'
  | 'closeBatch'
> {
  const { pool, now, batchFor, lock, audited, view, detail } = desk(deps);

  /** The batch under its lock, at the hub and not yet reconciled; the first check begins it. */
  const checking = async (tx: Tx, batchId: string): Promise<BatchRow> => {
    const current = await lock(tx, batchId);
    if (current.state === 'arrived') {
      await move(tx, batchId, 'reconciling');
      return { ...current, state: 'reconciling' };
    }
    if (current.state !== 'reconciling' && current.state !== 'disputed') {
      throw new LogisticsError('LOGISTICS.WRONG_STATE');
    }
    return current;
  };

  const mayRaise = (authority: Authority, raised: RaisedDiscrepancy) => {
    if (!isUuidV7(raised.discrepancy) || !(raised.dueAt.getTime() > now().getTime())) {
      throw new LogisticsError('LOGISTICS.BAD_ENTRY');
    }
    if (!codesFor(authority).discrepancy.includes(raised.reasonCode)) {
      throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
    }
  };

  /** Who holds the object owns the disagreement; somebody else settles it (DM-08 §06). */
  const raise = async (tx: Tx, batch: BatchRow, authority: Authority, raised: Raising) => {
    await tx.query(
      `INSERT INTO app.discrepancy (discrepancy_id, batch_id, manifest_line_id, kind,
         unexpected_piece_ref, raised_reason, owner_principal, sla_due_at, raised_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        raised.discrepancy,
        batch.batch_id,
        raised.line,
        raised.kind,
        raised.kind === 'unexpected' ? raised.found : null,
        raised.reasonCode,
        authority.context.actor,
        raised.dueAt,
        now(),
      ],
    );
    if (batch.state === 'reconciling') await move(tx, batch.batch_id, 'disputed');
    await writeOutbox(
      tx,
      FORM,
      DiscrepancyRaised.topic,
      DiscrepancyRaised.create({
        aggregateId: batch.batch_ref,
        context: authority.context,
        payload: {
          batch_ref: batch.batch_ref,
          discrepancy_ref: raised.discrepancy,
          kind: raised.kind,
          line_ref: raised.line,
          piece_ref: isDisplayId('piece', raised.found) ? raised.found : null,
          reason_code: raised.reasonCode,
          owner: authority.context.actor,
          sla_due_at: rfc3339(raised.dueAt),
        },
      }),
    );
    await audited(tx, authority, batch.batch_ref, 'discrepancy_raised', {
      kind: 'create',
      after: {
        discrepancy_id: raised.discrepancy,
        kind: raised.kind,
        reason_code: raised.reasonCode,
      },
    });
  };

  const discrepancy = async (db: Pick<Tx, 'query'>, id: string) => {
    if (!isUuidV7(id)) return undefined;
    const { rows } = await db.query<DiscrepancyRow>(
      `${fromDiscrepancy} WHERE x.discrepancy_id = $1`,
      [id],
    );
    return rows[0];
  };

  /** The batch's freight is recorded until it closes, and never on a batch that went nowhere. */
  const takesFreight = async (tx: Tx, batchId: string) => {
    const { state } = await lock(tx, batchId);
    if (state === 'closed' || state === 'cancelled') {
      throw new LogisticsError('LOGISTICS.WRONG_STATE');
    }
  };

  return {
    async checkLine(caller, input) {
      if (
        !isUuidV7(input.line) ||
        !(input.outcome === 'matched' || LINE_PROBLEMS.includes(input.outcome))
      ) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const problem = input.outcome === 'matched' ? null : input;
      const note = problem === null ? null : text(problem.note, 1000);
      const { row, authority } = await batchFor(caller, input.batch, 'batch.reconcile');
      if (problem !== null) mayRaise(authority, problem);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        const line = (await linesOf(tx, row.batch_id)).find(
          (one) => one.manifest_line_id === input.line,
        );
        if (line === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_LINE');
        if (line.arrival_outcome !== null) {
          // Set once: a check that can be run again to another answer is not evidence (§05).
          if (line.arrival_outcome === input.outcome && line.arrival_note === note) return;
          throw new LogisticsError('LOGISTICS.CHECKED_ALREADY');
        }
        const batch = await checking(tx, current.batch_id);
        await tx.query(
          `UPDATE app.manifest_line SET arrival_outcome = $2, arrived_at = $3, arrival_note = $4
            WHERE manifest_line_id = $1`,
          [input.line, input.outcome, now(), note],
        );
        await audited(tx, authority, row.batch_ref, 'line_checked', {
          kind: 'update',
          before: { line_id: input.line, outcome: null },
          after: { line_id: input.line, outcome: input.outcome },
        });
        if (problem !== null) {
          await raise(tx, batch, authority, {
            ...problem,
            kind: problem.outcome,
            found: line.piece_ref,
          });
        }
      });
      return detail(input.batch, authority.context.isSynthetic);
    },

    async recordUnexpected(caller, input) {
      const found = text(input.found, 200);
      const { row, authority } = await batchFor(caller, input.batch, 'batch.reconcile');
      mayRaise(authority, input);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const batch = await checking(tx, row.batch_id);
        const earlier = await discrepancy(tx, input.discrepancy);
        if (earlier !== undefined) {
          if (earlier.batch_id === row.batch_id && earlier.found === found) return;
          throw new LogisticsError('LOGISTICS.CONFLICT');
        }
        if ((await linesOf(tx, row.batch_id)).some((line) => line.piece_ref === found)) {
          throw new LogisticsError('LOGISTICS.ON_THE_MANIFEST');
        }
        await raise(tx, batch, authority, { ...input, kind: 'unexpected', line: null, found });
      });
      return detail(input.batch, authority.context.isSynthetic);
    },

    async settleDiscrepancy(caller, input) {
      const lossMinor = input.lossMinor;
      if (lossMinor !== null && !PAISE.test(lossMinor)) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      // Two people are on the row itself: who raised it, and who settles it (DM-08 §06).
      const permission =
        lossMinor === null ? 'batch.discrepancy.resolve' : 'batch.discrepancy.write_off';
      const known = await discrepancy(pool, input.discrepancy);
      const how = { dualControl: 'own_row' } as const;
      if (known === undefined) {
        await authorise(deps.access(), { ...how, caller, permission });
        throw new LogisticsError('LOGISTICS.UNKNOWN_DISCREPANCY');
      }
      const { authority } = await batchFor(caller, known.batch_ref, permission, how);
      if (!codesFor(authority).discrepancy.includes(input.reasonCode)) {
        throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
      }
      const status = lossMinor === null ? 'resolved' : 'written_off';
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await lock(tx, known.batch_id);
        const current = await discrepancy(tx, input.discrepancy);
        if (current === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_DISCREPANCY');
        if (current.status !== 'open') {
          if (
            current.status === status &&
            current.resolved_by === caller.actor &&
            current.resolution_reason === input.reasonCode &&
            (current.loss_minor?.toString() ?? null) === lossMinor
          ) {
            return;
          }
          throw new LogisticsError('LOGISTICS.SETTLED_ALREADY');
        }
        if (current.owner_principal === caller.actor) {
          throw new LogisticsError('LOGISTICS.OWN_DISCREPANCY');
        }
        await tx.query(
          `UPDATE app.discrepancy SET status = $2, resolution_reason = $3, resolved_by = $4,
                  resolved_at = $5, loss_minor = $6 WHERE discrepancy_id = $1`,
          [input.discrepancy, status, input.reasonCode, caller.actor, now(), lossMinor],
        );
        // The counter moved with it: with nothing left open, the batch is being checked again.
        const after = await lock(tx, known.batch_id);
        if (after.state === 'disputed' && after.open_discrepancy_count === 0) {
          await move(tx, known.batch_id, 'reconciling');
        }
        await audited(tx, authority, known.batch_ref, 'discrepancy_settled', {
          kind: 'update',
          before: { discrepancy_id: input.discrepancy, status: 'open', loss_minor: null },
          after: { discrepancy_id: input.discrepancy, status, loss_minor: lossMinor },
        });
      });
      return detail(known.batch_ref, authority.context.isSynthetic);
    },

    async openDiscrepancies(caller) {
      await authorise(deps.access(), { caller, permission: 'batch.view' });
      const { rows } = await pool.query<DiscrepancyRow>(
        `${fromDiscrepancy} WHERE x.status = 'open'
          ORDER BY x.sla_due_at, x.discrepancy_id LIMIT ${String(MOST)}`,
      );
      return rows.map(discrepancyOut);
    },

    async completeReconciliation(caller: Caller, batch: string) {
      const { row, authority } = await batchFor(caller, batch, 'batch.reconcile');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'reconciled') return;
        if (current.state === 'disputed') throw new LogisticsError('LOGISTICS.DISCREPANCY_OPEN');
        if (current.state !== 'reconciling') throw new LogisticsError('LOGISTICS.WRONG_STATE');
        const lines = await linesOf(tx, row.batch_id);
        const { rows } = await tx.query<DiscrepancyRow>(
          `${fromDiscrepancy} WHERE x.batch_id = $1`,
          [row.batch_id],
        );
        const settled = new Map(rows.map((one) => [one.manifest_line_id, one.status]));
        const reconciledAt = now();
        const refs = lineRefs(lines).map((line, index) => {
          const outcome = lines[index]?.arrival_outcome ?? null;
          if (outcome === null) throw new LogisticsError('LOGISTICS.LINES_UNCHECKED');
          const how = settled.get(line.line_ref);
          return { ...line, outcome, settled: how === undefined || how === 'open' ? null : how };
        });
        await move(tx, row.batch_id, 'reconciled', ', reconciled_at = $3', [reconciledAt]);
        await writeOutbox(
          tx,
          FORM,
          BatchReconciled.topic,
          BatchReconciled.create({
            aggregateId: row.batch_ref,
            context: authority.context,
            occurredAt: reconciledAt,
            payload: {
              batch_ref: row.batch_ref,
              cluster_ref: row.cluster_id,
              reconciled_at: rfc3339(reconciledAt),
              lines: refs,
              unexpected_count: rows.filter((one) => one.kind === 'unexpected').length,
            },
          }),
        );
        await audited(tx, authority, row.batch_ref, 'reconciled', {
          kind: 'update',
          before: { state: 'reconciling' },
          after: { state: 'reconciled' },
        });
      });
      return view(batch);
    },

    async recordFreight(caller, input) {
      if (
        !isUuidV7(input.freight) ||
        !FREIGHT_KINDS.includes(input.kind) ||
        !PAISE.test(input.amountMinor)
      ) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const vendorNote = text(input.vendorNote, 300);
      const documentRef = text(input.documentRef, 100);
      const { row, authority } = await batchFor(caller, input.batch, 'batch.reconcile');
      try {
        await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          await takesFreight(tx, row.batch_id);
          const { rows } = await tx.query<{ same: boolean }>(
            `SELECT batch_id = $2 AND cost_kind = $3 AND amount_minor = $4 AND document_ref = $5
                      AS same
               FROM app.inbound_freight WHERE inbound_freight_id = $1`,
            [input.freight, row.batch_id, input.kind, input.amountMinor, documentRef],
          );
          const [earlier] = rows;
          if (earlier !== undefined) {
            if (earlier.same) return;
            throw new LogisticsError('LOGISTICS.CONFLICT');
          }
          await tx.query(
            `INSERT INTO app.inbound_freight (inbound_freight_id, batch_id, cost_kind,
               amount_minor, vendor_note, document_ref, recorded_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [
              input.freight,
              row.batch_id,
              input.kind,
              input.amountMinor,
              vendorNote,
              documentRef,
              caller.actor,
            ],
          );
          await audited(tx, authority, row.batch_ref, 'freight_recorded', {
            kind: 'create',
            after: {
              freight_id: input.freight,
              cost_kind: input.kind,
              amount_minor: input.amountMinor,
            },
          });
        });
      } catch (error) {
        // One receipt, claimed once (DM-08 §07): two people catching up on the same paperwork.
        if (constraintOf(error) === 'inbound_freight_document_uq') {
          throw new LogisticsError('LOGISTICS.RECEIPT_TWICE');
        }
        throw error;
      }
      return detail(input.batch, authority.context.isSynthetic);
    },

    async removeFreight(caller, { batch, freight }) {
      if (!isUuidV7(freight)) throw new LogisticsError('LOGISTICS.UNKNOWN_FREIGHT');
      const { row, authority } = await batchFor(caller, batch, 'batch.reconcile');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await takesFreight(tx, row.batch_id);
        const { rows } = await tx.query<{ cost_kind: string; amount_minor: bigint }>(
          `DELETE FROM app.inbound_freight WHERE inbound_freight_id = $1 AND batch_id = $2
           RETURNING cost_kind, amount_minor`,
          [freight, row.batch_id],
        );
        const [gone] = rows;
        if (gone === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_FREIGHT');
        await audited(tx, authority, row.batch_ref, 'freight_removed', {
          kind: 'delete',
          before: {
            freight_id: freight,
            cost_kind: gone.cost_kind,
            amount_minor: gone.amount_minor.toString(),
          },
        });
      });
      return detail(batch, authority.context.isSynthetic);
    },

    async closeBatch(caller, { batch, reasonCode, costNothing }) {
      const { row, authority } = await batchFor(caller, batch, 'batch.reconcile');
      if (!codesFor(authority).batch.includes(reasonCode)) {
        throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'closed') return;
        if (current.state !== 'reconciled') throw new LogisticsError('LOGISTICS.WRONG_STATE');
        const total = current.freight_total_minor;
        // "This cost nothing" and "nobody has entered it yet" are different facts (DM-08 §07).
        if ((total === 0n) !== costNothing) {
          throw new LogisticsError(
            costNothing ? 'LOGISTICS.FREIGHT_RECORDED' : 'LOGISTICS.FREIGHT_MISSING',
          );
        }
        // Lines in one order, always (DM-08 §13), each bearing its weight's part of the cost.
        const lines = [...(await linesOf(tx, row.batch_id))].sort((a, b) =>
          a.manifest_line_id < b.manifest_line_id ? -1 : 1,
        );
        const shares = allocate(
          fromMinor(total, INR),
          lines.map((line) => BigInt(line.declared_weight_g)),
        );
        for (const [index, line] of lines.entries()) {
          await tx.query(
            'UPDATE app.manifest_line SET freight_share_minor = $2 WHERE manifest_line_id = $1',
            [line.manifest_line_id, shares[index]?.minor.toString()],
          );
        }
        await move(tx, row.batch_id, 'closed', ', closed_at = $3, terminal_reason = $4', [
          now(),
          reasonCode,
        ]);
        await audited(tx, authority, row.batch_ref, 'closed', {
          kind: 'update',
          before: { state: 'reconciled', reason_code: null },
          after: { state: 'closed', reason_code: reasonCode },
        });
      });
      return detail(batch, authority.context.isSynthetic);
    },
  };
}
