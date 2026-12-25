import type { HubContract, StandardDraft } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { fromDisplayId, isDisplayId, isUuidV7, newUuidV7 } from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
import { ruleInForceOrNone } from '@kalakar/rules';
import { HubError } from '../domain/errors.js';
import {
  PACKING_SPEC,
  checklistOf,
  checklistSet,
  packingOf,
  standardOf,
  standardSubject,
} from '../domain/standards.js';
import { OWNER, type HubDeps } from './deps.js';
import { desk } from './shared.js';

const APPROVE = 'engine.rule_version.approve';
const CRAFT_SET = /^qc\.checklist\.(craft_[0-9a-z]{26})$/;

interface RuleRow {
  rule_version_id: string;
  rule_set: string;
  version_no: number;
  body: unknown;
  created_by: string;
  created_at: Date;
}

const craftOf = (ruleSet: string): string | null => {
  const craft = CRAFT_SET.exec(ruleSet)?.[1];
  // The set's name is lower case throughout; a craft's ID is upper case after its prefix.
  return craft === undefined ? null : `craft_${craft.slice('craft_'.length).toUpperCase()}`;
};

/**
 * The hub's two standards (tasks 2.11, 2.12; DM-09 §04, §07): a checklist for each craft and one
 * packing specification. Nobody here invents one. A founder writes it, the other approves exactly that
 * text, and the first puts it in force, as hold.rules is (decisions 0056, 0075). An older version is
 * superseded, never edited, so what was judged under it stays legible.
 */
export function standards(
  deps: HubDeps,
): Pick<
  HubContract,
  'checklist' | 'packingSpec' | 'standardDrafts' | 'writeStandard' | 'activateStandard'
> {
  const { pool, now, may, audited } = desk(deps);

  // Only the initial read can happen before asking for or spending a ticket.
  // A synthetic session can view the hub under 0075, but cannot author a
  // shared production rule or consume approval on the way to a refusal.
  const mayWrite = async (caller: Caller) => {
    const authority = await may(caller, 'hub.view');
    if (deps.production && authority.context.isSynthetic) throw new HubError('HUB.TEST_ACCOUNT');
  };

  const inForce = async <Body>(ruleSet: string, read: (body: unknown) => Body) => {
    const rule = await ruleInForceOrNone(pool, ruleSet, now());
    return rule === undefined
      ? null
      : {
          version: `${rule.ruleSet}@${String(rule.versionNo)}`,
          versionNo: rule.versionNo,
          body: read(rule.body),
          since: rule.effectiveFrom,
        };
  };

  const draftById = async (id: string): Promise<RuleRow | undefined> => {
    const { rows } = await pool.query<RuleRow>(
      `SELECT rule_version_id, rule_set, version_no, body, created_by, created_at
         FROM app.rule_version WHERE rule_version_id = $1 AND status = 'draft'`,
      [id],
    );
    return rows[0];
  };

  return {
    async checklist(caller, craft) {
      await may(caller, 'hub.view');
      return isDisplayId('craft', craft) ? inForce(checklistSet(craft), checklistOf) : null;
    },

    async packingSpec(caller) {
      await may(caller, 'hub.view');
      return inForce(PACKING_SPEC, packingOf);
    },

    async standardDrafts(caller) {
      await may(caller, 'hub.view');
      const { rows } = await pool.query<RuleRow>(
        `SELECT rule_version_id, rule_set, version_no, body, created_by, created_at
           FROM app.rule_version WHERE status = 'draft' ORDER BY created_at DESC LIMIT 100`,
      );
      return rows.map((row): StandardDraft => ({
        draft: row.rule_version_id,
        subjectRef: standardSubject(row.rule_set, row.version_no, row.body),
        kind: row.rule_set === PACKING_SPEC ? 'packing_spec' : 'checklist',
        craft: craftOf(row.rule_set),
        versionNo: row.version_no,
        body: standardOf(row.rule_set, row.body),
        writtenBy: row.created_by,
        writtenAt: row.created_at,
      }));
    },

    async writeStandard(caller, input) {
      await mayWrite(caller);
      if (!isUuidV7(input.draft)) throw new HubError('HUB.BAD_ENTRY');
      if (input.kind === 'checklist' && !isDisplayId('craft', input.craft)) {
        throw new HubError('HUB.BAD_ENTRY');
      }
      const ruleSet = input.kind === 'checklist' ? checklistSet(input.craft) : PACKING_SPEC;
      const body = standardOf(ruleSet, input.body);
      const { rows } = await pool.query<{ next: number }>(
        `SELECT COALESCE(max(version_no), 0)::int + 1 AS next FROM app.rule_version
          WHERE rule_set = $1`,
        [ruleSet],
      );
      const version = rows[0]?.next ?? 1;
      // Identity refuses anyone who may not ask for this, before a word of it is kept.
      const asked = await deps.staff().requestApproval(caller, {
        permission: APPROVE,
        subjectRef: standardSubject(ruleSet, version, body),
        justification: input.justification,
      });
      await transaction(deps.owner, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query(`SET LOCAL ROLE ${OWNER}`);
        const { rowCount } = await tx.query(
          `INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from,
             body, status, created_by) VALUES ($1, $2, $3, $4, $5, 'draft', $6)
           ON CONFLICT DO NOTHING`,
          [input.draft, ruleSet, version, now(), JSON.stringify(body), caller.actor],
        );
        // Two people wrote one at once: the approval asked for names a version this is not.
        if (rowCount !== 1) throw new HubError('HUB.WRITTEN_MEANWHILE');
      });
      return asked;
    },

    async activateStandard(caller, { draft, approvalId }) {
      await mayWrite(caller);
      if (!isUuidV7(draft) || !isUuidV7(approvalId)) throw new HubError('HUB.APPROVAL_REQUIRED');
      const row = await draftById(draft);
      if (row === undefined) throw new HubError('HUB.UNKNOWN_DRAFT');
      const body = standardOf(row.rule_set, row.body);
      // Identity spends the approval: it was for exactly this set, version and text.
      const authority = await may(caller, APPROVE, {
        dualControl: {
          requestId: approvalId,
          subjectRef: standardSubject(row.rule_set, row.version_no, body),
        },
      });
      const proof = authority.elevation;
      if (
        proof.kind !== 'dual_control' ||
        proof.approvedBy === caller.actor ||
        row.created_by !== caller.actor
      ) {
        throw new HubError('HUB.APPROVAL_REQUIRED');
      }
      const craft = craftOf(row.rule_set);
      await transaction(deps.owner, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query(`SET LOCAL ROLE ${OWNER}`);
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [row.rule_set]);
        // Another approved version may have gone live while this one waited.
        // Keep the guard inside the per-rule lock, ahead of any code changes.
        const current = await tx.query(
          `SELECT 1 FROM app.rule_version
            WHERE rule_set = $1 AND status = 'active' AND version_no > $2`,
          [row.rule_set, row.version_no],
        );
        if (current.rows.length) throw new HubError('HUB.WRITTEN_MEANWHILE');
        for (const finding of 'findings' in body ? body.findings : []) {
          const { rows } = await tx.query<{ severity: string; craft_id: string | null }>(
            'SELECT severity, craft_id FROM app.qc_finding_code WHERE code = $1',
            [finding.code],
          );
          const [known] = rows;
          const craftId =
            finding.everyCraft || craft === null ? null : fromDisplayId('craft', craft);
          if (known === undefined) {
            await tx.query(
              `INSERT INTO app.qc_finding_code (qc_finding_code_id, code, craft_id, severity,
                 display_label) VALUES ($1, $2, $3, $4, $5)`,
              [newUuidV7(), finding.code, craftId, finding.severity, finding.label],
            );
          } else if (
            // A code means in November what it meant in March, and for every craft that uses it.
            known.severity !== finding.severity ||
            (known.craft_id !== null && known.craft_id !== craftId)
          ) {
            throw new HubError('HUB.CODE_MEANS_OTHERWISE');
          }
        }
        const at = now();
        await tx.query(
          `UPDATE app.rule_version SET status = 'superseded', effective_to = $2
            WHERE rule_set = $1 AND status = 'active' AND effective_to IS NULL`,
          [row.rule_set, at],
        );
        const { rowCount } = await tx.query(
          `UPDATE app.rule_version SET status = 'active', approved_by = $2, effective_from = $3
            WHERE rule_version_id = $1 AND status = 'draft'`,
          [draft, proof.approvedBy, at],
        );
        if (rowCount !== 1) throw new HubError('HUB.UNKNOWN_DRAFT');
        await audited(tx, authority, ['hub_standard', draft], 'activated', {
          kind: 'create',
          after: {
            rule_set: row.rule_set,
            version_no: row.version_no.toString(),
            approved_by_user_id: proof.approvedBy,
          },
        });
      });
    },
  };
}
