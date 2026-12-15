import { writeAudit } from '@kalakar/audit';
import type {
  PricingBandsDraft,
  PricingBandsView,
  PricingContract,
  StaffContract,
} from '@kalakar/contracts';
import { transaction, type Pool } from '@kalakar/db';
import { isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { formOf } from '@kalakar/outbox';
import { authorise, type AccessContract, type Caller, type Permission } from '@kalakar/permissions';
import { ruleInForceOrNone } from '@kalakar/rules';
import { RULE_SET, bandsOf, rangeFor, subjectOf, withCraftBand } from '../domain/bands.js';
import { PricingError } from '../domain/errors.js';

export const ENGINE = 'ENG-03';
export const DATABASE = 'kalakar_eng_pricing';
export const OWNER = 'kalakar_eng_pricing_owner';
export const FORM = formOf(DATABASE);
const APPROVE = 'engine.rule_version.approve';
const CRAFT = /^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export interface PricingDeps {
  readonly pool: Pool;
  /** The migrator, acting as the owner: the only role that may set a draft's start (DM-18 §04). */
  readonly owner: Pool;
  readonly access: () => AccessContract;
  readonly staff: () => Pick<StaffContract, 'requestApproval'>;
  /** In production a test account changes no rule. */
  readonly production: boolean;
  readonly now?: () => Date;
}

interface DraftRow {
  rule_version_id: string;
  version_no: number;
  body: unknown;
  created_by: string;
  created_at: Date;
}

/**
 * ENG-03 (DM-18 §08; decision 0087): the bands in force, the range a piece's price may take, and the
 * crafts' classes, written by one founder and approved by the other. The blueprint's figures are
 * never changed here: a new version replaces only the map.
 */
export function pricingDesk(deps: PricingDeps): PricingContract {
  const now = deps.now ?? (() => new Date());
  const may = async (caller: Caller, permission: Permission, how = {}) => {
    const authority = await authorise(deps.access(), { ...how, caller, permission });
    if (permission !== 'piece.view' && deps.production && authority.context.isSynthetic) {
      throw new PricingError('PRICING.TEST_ACCOUNT');
    }
    return authority;
  };

  const inForce = async () => {
    const rule = await ruleInForceOrNone(deps.pool, RULE_SET, now());
    if (rule === undefined) return null;
    return { rule, bands: bandsOf(rule.body) };
  };

  const draftById = async (id: string): Promise<DraftRow | undefined> => {
    const { rows } = await deps.pool.query<DraftRow>(
      `SELECT rule_version_id, version_no, body, created_by, created_at FROM app.rule_version
        WHERE rule_version_id = $1 AND rule_set = $2 AND status = 'draft'`,
      [id, RULE_SET],
    );
    return rows[0];
  };

  return {
    async bands(caller) {
      await may(caller, 'piece.view');
      const current = await inForce();
      const { rows } = await deps.pool.query<DraftRow>(
        `SELECT rule_version_id, version_no, body, created_by, created_at FROM app.rule_version
          WHERE rule_set = $1 AND status = 'draft' ORDER BY created_at DESC LIMIT 50`,
        [RULE_SET],
      );
      const view: PricingBandsView | null =
        current === null
          ? null
          : {
              ruleVersionId: current.rule.ruleVersionId,
              versionNo: current.rule.versionNo,
              since: current.rule.effectiveFrom,
              ...current.bands,
            };
      return {
        inForce: view,
        drafts: rows.map((row): PricingBandsDraft => ({
          draft: row.rule_version_id,
          versionNo: row.version_no,
          craftBand: bandsOf(row.body).craftBand,
          writtenBy: row.created_by,
          writtenAt: row.created_at,
        })),
      };
    },

    async quote(caller, { craft, payoutMinor }) {
      await may(caller, 'piece.view');
      if (!CRAFT.test(craft) || payoutMinor <= 0n) throw new PricingError('PRICING.BAD_ENTRY');
      const current = await inForce();
      if (current === null) throw new PricingError('PRICING.NO_RULE');
      const cls = current.bands.craftBand[craft];
      const band = current.bands.bands.find((one) => one.class === cls);
      if (band === undefined) throw new PricingError('PRICING.NO_BAND', craft);
      if (band.basis !== 'artisan_payout')
        throw new PricingError('PRICING.OTHER_BASIS', band.class);
      const range = rangeFor(payoutMinor, band);
      return {
        ruleVersionId: current.rule.ruleVersionId,
        versionNo: current.rule.versionNo,
        class: band.class,
        ...range,
        floorMinor: current.bands.floorMinor,
        belowFloor: range.maxMinor < current.bands.floorMinor,
      };
    },

    async writeBands(caller, { draft, craftBand, justification }) {
      if (!isUuidV7(draft)) throw new PricingError('PRICING.BAD_ENTRY');
      const viewer = await may(caller, 'piece.view');
      if (deps.production && viewer.context.isSynthetic) {
        throw new PricingError('PRICING.TEST_ACCOUNT');
      }
      const current = await inForce();
      if (current === null) throw new PricingError('PRICING.NO_RULE');
      const classes = new Set(current.bands.bands.map((band) => band.class));
      for (const [craft, cls] of Object.entries(craftBand)) {
        if (!isDisplayId('craft', craft) || !classes.has(cls)) {
          throw new PricingError('PRICING.BAD_MAP', craft);
        }
      }
      const body = withCraftBand(current.rule.body as Record<string, unknown>, craftBand);
      const { rows } = await deps.pool.query<{ next: number }>(
        `SELECT COALESCE(max(version_no), 0)::int + 1 AS next FROM app.rule_version
          WHERE rule_set = $1`,
        [RULE_SET],
      );
      const versionNo = rows[0]?.next ?? 1;
      // Identity refuses anyone who may not ask for this, before a word of it is kept.
      const asked = await deps.staff().requestApproval(caller, {
        permission: APPROVE,
        subjectRef: subjectOf(versionNo, body),
        justification,
      });
      const { rowCount } = await deps.pool.query(
        `INSERT INTO app.rule_version (rule_version_id, rule_set, version_no, effective_from, body,
           status, created_by) VALUES ($1, $2, $3, $4, $5, 'draft', $6)
         ON CONFLICT DO NOTHING`,
        [draft, RULE_SET, versionNo, now(), JSON.stringify(body), caller.actor],
      );
      if (rowCount !== 1) throw new PricingError('PRICING.WRITTEN_MEANWHILE');
      return asked;
    },

    async activateBands(caller, { draft, approvalId }) {
      if (!isUuidV7(draft) || !isUuidV7(approvalId)) {
        throw new PricingError('PRICING.APPROVAL_REQUIRED');
      }
      const row = await draftById(draft);
      if (row === undefined) throw new PricingError('PRICING.UNKNOWN_DRAFT');
      // Identity spends the approval: it was for exactly this version and map, by another person.
      const authority = await may(caller, APPROVE, {
        dualControl: {
          requestId: approvalId,
          subjectRef: subjectOf(row.version_no, row.body as Record<string, unknown>),
        },
      });
      const proof = authority.elevation;
      if (
        proof.kind !== 'dual_control' ||
        proof.approvedBy === caller.actor ||
        row.created_by !== caller.actor
      ) {
        throw new PricingError('PRICING.APPROVAL_REQUIRED');
      }
      await transaction(deps.owner, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query(`SET LOCAL ROLE ${OWNER}`);
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [RULE_SET]);
        const at = now();
        // The one before must have begun before this one does (DM-18's rule_version_window).
        const { rowCount: later } = await tx.query(
          `SELECT 1 FROM app.rule_version
            WHERE rule_set = $1 AND status = 'active' AND effective_from >= $2`,
          [RULE_SET, at],
        );
        if (later !== 0) throw new PricingError('PRICING.WRITTEN_MEANWHILE');
        const { rows: ended } = await tx.query<{ rule_version_id: string }>(
          `UPDATE app.rule_version SET status = 'superseded', effective_to = $2
            WHERE rule_set = $1 AND status = 'active' AND effective_to IS NULL
            RETURNING rule_version_id`,
          [RULE_SET, at],
        );
        const { rowCount } = await tx.query(
          `UPDATE app.rule_version SET status = 'active', approved_by = $2, effective_from = $3
            WHERE rule_version_id = $1 AND status = 'draft'`,
          [draft, proof.approvedBy, at],
        );
        if (rowCount !== 1) throw new PricingError('PRICING.UNKNOWN_DRAFT');
        const audited = (
          id: string,
          action: string,
          before: Readonly<Record<string, string | null>>,
          after: Readonly<Record<string, string | null>>,
        ) =>
          writeAudit(tx, FORM, {
            ...authority,
            serviceId: ENGINE,
            entityType: 'pricing_bands',
            entityId: toDisplayId('rule', id as Id<'rule'>),
            action,
            change: { kind: 'update', before, after },
          });
        for (const { rule_version_id: id } of ended) {
          await audited(
            id,
            'version_superseded',
            { status: 'active', successor_id: null },
            { status: 'superseded', successor_id: toDisplayId('rule', draft as Id<'rule'>) },
          );
        }
        await audited(
          draft,
          'version_approved',
          { status: 'draft', version_no: row.version_no.toString(), approved_by_user_id: null },
          {
            status: 'active',
            version_no: row.version_no.toString(),
            approved_by_user_id: proof.approvedBy,
          },
        );
      });
    },
  };
}
