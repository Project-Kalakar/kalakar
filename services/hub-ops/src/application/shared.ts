import { writeAudit } from '@kalakar/audit';
import {
  HUB_RESOLUTION_CODES,
  SYNTHETIC_HUB_CODES,
  type BinZone,
  type HubExceptionKind,
  type HubPieceView,
  type TravelPiece,
} from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import {
  authorise,
  type AccessRequest,
  type Authority,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { HubError } from '../domain/errors.js';
import { FORM, SERVICE, type HubDeps } from './deps.js';

export type Reader = Pick<Tx, 'query'>;
type How = Omit<AccessRequest, 'caller' | 'permission' | 'scope'>;

/**
 * How long somebody has to settle what the hub raises by itself. Both worked examples in DM-08 §06
 * and DM-09 §11 give about two days; nothing states a rule, so it is one constant (decision 0075).
 */
const SETTLE_WITHIN_MS = 48 * 60 * 60 * 1000;

export interface IntakeRow {
  piece_id: string;
  piece_ref: string;
  hub_id: string;
  bin_id: string;
  bin_code: string;
  zone: BinZone;
  arrival_kind: HubPieceView['arrivalKind'];
  batch_ref: string | null;
  manifest_line_id: string | null;
  condition_on_arrival: HubPieceView['condition'];
  condition_note: string | null;
  received_by: string;
  received_at: Date;
}

interface AttemptRow {
  piece_id: string;
  qc_attempt_id: string;
  qc_ref: string;
  attempt_no: number;
  verdict: HubPieceView['attempts'][number]['verdict'];
  verdict_reason: string;
  items_checked: number;
  checklist: string;
  inspector: string;
  photo_asset_id: string | null;
  inspected_at: Date;
}

interface FindingRow {
  qc_attempt_id: string;
  checklist_item: string;
  code: string;
  severity: 'minor' | 'major';
  display_label: string;
  note: string | null;
}

interface PackedRow {
  piece_id: string;
  fragility_class: NonNullable<HubPieceView['packed']>['fragility'];
  spec: string;
  gross_weight_g: number;
  length_mm: number;
  width_mm: number;
  height_mm: number;
  packed_by: string;
  packed_at: Date;
}

interface DispatchedRow {
  piece_id: string;
  courier_code: string | null;
  consignment_awb: string | null;
  handed_over_to: string;
  dispatched_by: string;
  dispatched_at: Date;
}

export const fromIntake = `SELECT i.piece_id, i.piece_ref, i.hub_id, i.bin_id, b.bin_code, b.zone,
  i.arrival_kind, i.batch_ref, i.manifest_line_id, i.condition_on_arrival, i.condition_note,
  i.received_by, i.received_at FROM app.intake_record i JOIN app.bin b ON b.bin_id = i.bin_id`;

/** What a person typed, trimmed, within a length a screen can show. */
export function text(value: string, most: number): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > most) throw new HubError('HUB.BAD_ENTRY');
  return trimmed;
}

export const codesFor = (authority: Authority) => ({
  resolutions: [
    ...HUB_RESOLUTION_CODES,
    ...(authority.context.isSynthetic ? SYNTHETIC_HUB_CODES : []),
  ],
  synthetic: authority.context.isSynthetic,
});

/** What the hub knows of these pieces, with every inspection, oldest first. */
export async function hubPieces(
  db: Reader,
  intakes: readonly IntakeRow[],
): Promise<readonly HubPieceView[]> {
  if (intakes.length === 0) return [];
  const ids = [intakes.map((row) => row.piece_id)];
  const { rows: attempts } = await db.query<AttemptRow>(
    `SELECT a.piece_id, a.qc_attempt_id, a.qc_ref, a.attempt_no, a.verdict, a.verdict_reason,
            a.items_checked, r.rule_set || '@' || r.version_no AS checklist, a.inspector,
            a.photo_asset_id, a.inspected_at
       FROM app.qc_attempt a JOIN app.rule_version r
         ON r.rule_version_id = a.checklist_rule_version_id
      WHERE a.piece_id = ANY($1::uuid[]) ORDER BY a.piece_id, a.attempt_no`,
    ids,
  );
  const { rows: findings } = await db.query<FindingRow>(
    `SELECT f.qc_attempt_id, f.checklist_item, c.code, c.severity, c.display_label, f.note
       FROM app.qc_finding f JOIN app.qc_finding_code c
         ON c.qc_finding_code_id = f.qc_finding_code_id
      WHERE f.piece_id = ANY($1::uuid[]) ORDER BY f.checklist_item, c.code`,
    ids,
  );
  const { rows: packed } = await db.query<PackedRow>(
    `SELECT p.piece_id, p.fragility_class, r.rule_set || '@' || r.version_no AS spec,
            p.gross_weight_g, p.length_mm, p.width_mm, p.height_mm, p.packed_by, p.packed_at
       FROM app.packing_record p JOIN app.rule_version r
         ON r.rule_version_id = p.spec_rule_version_id
      WHERE p.piece_id = ANY($1::uuid[])`,
    ids,
  );
  const { rows: dispatched } = await db.query<DispatchedRow>(
    `SELECT piece_id, courier_code, consignment_awb, handed_over_to, dispatched_by, dispatched_at
       FROM app.dispatch_record WHERE piece_id = ANY($1::uuid[])`,
    ids,
  );
  return intakes.map((row) => {
    const own = attempts.filter((one) => one.piece_id === row.piece_id);
    const box = packed.find((one) => one.piece_id === row.piece_id);
    const gone = dispatched.find((one) => one.piece_id === row.piece_id);
    return {
      piece: row.piece_ref,
      hub: row.hub_id,
      bin: { bin: row.bin_id, code: row.bin_code, zone: row.zone },
      arrivalKind: row.arrival_kind,
      batch: row.batch_ref,
      condition: row.condition_on_arrival,
      conditionNote: row.condition_note,
      receivedBy: row.received_by,
      receivedAt: row.received_at,
      attempts: own.map((one) => ({
        attempt: one.qc_attempt_id,
        ref: one.qc_ref,
        attemptNo: one.attempt_no,
        verdict: one.verdict,
        reasonCode: one.verdict_reason,
        itemsChecked: one.items_checked,
        checklistVersion: one.checklist,
        inspector: one.inspector,
        photo:
          one.photo_asset_id === null
            ? null
            : toDisplayId('asset', one.photo_asset_id as Id<'asset'>),
        inspectedAt: one.inspected_at,
        findings: findings
          .filter((finding) => finding.qc_attempt_id === one.qc_attempt_id)
          .map((finding) => ({
            item: finding.checklist_item,
            code: finding.code,
            severity: finding.severity,
            label: finding.display_label,
            note: finding.note,
          })),
      })),
      packed:
        box === undefined
          ? null
          : {
              fragility: box.fragility_class,
              specVersion: box.spec,
              grossWeightG: box.gross_weight_g,
              dimensionsMm: { length: box.length_mm, width: box.width_mm, height: box.height_mm },
              packedBy: box.packed_by,
              packedAt: box.packed_at,
            },
      dispatched:
        gone === undefined
          ? null
          : {
              courier: gone.courier_code,
              awb: gone.consignment_awb,
              handedOverTo: gone.handed_over_to,
              dispatchedBy: gone.dispatched_by,
              dispatchedAt: gone.dispatched_at,
            },
      next: nextStep(own.at(-1)?.verdict, box !== undefined, gone !== undefined),
    };
  });
}

function nextStep(
  verdict: HubPieceView['attempts'][number]['verdict'] | undefined,
  packed: boolean,
  gone: boolean,
): HubPieceView['next'] {
  if (gone || verdict === 'failed_major') return 'settled';
  if (verdict === undefined) return 'inspect';
  if (verdict === 'failed_minor') return 'rework';
  return packed ? 'dispatch' : 'pack';
}

/** What every step at the hub shares: who may, which piece, what is recorded and raised. */
export function desk(deps: HubDeps) {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  /** Where real rows live, a test account changes nothing: DM-09 cannot mark its own (R-0032). */
  const notAsTest = (authority: Authority): Authority => {
    if (deps.production && authority.context.isSynthetic) throw new HubError('HUB.TEST_ACCOUNT');
    return authority;
  };

  const intakeOf = async (db: Reader, pieceId: string): Promise<IntakeRow | undefined> => {
    const { rows } = await db.query<IntakeRow>(`${fromIntake} WHERE i.piece_id = $1`, [pieceId]);
    return rows[0];
  };

  return {
    pool,
    now,
    intakeOf,

    may: async (caller: Caller, permission: Permission, how: How = {}): Promise<Authority> => {
      const authority = await authorise(deps.access(), { ...how, caller, permission });
      return permission === 'hub.view' ? authority : notAsTest(authority);
    },

    /**
     * The piece as SVC-03 has it, and the authority to act on it for its cluster and craft. A piece
     * of the other kind of account does not exist here.
     */
    pieceFor: async (
      caller: Caller,
      ref: string,
      permission: Permission,
    ): Promise<{
      readonly piece: TravelPiece;
      readonly pieceId: string;
      readonly authority: Authority;
    }> => {
      const [piece] = isDisplayId('piece', ref) ? await deps.pieces().pieces([ref]) : [];
      if (piece === undefined) {
        await authorise(deps.access(), { caller, permission });
        throw new HubError('HUB.UNKNOWN_PIECE');
      }
      const authority = await authorise(deps.access(), {
        caller,
        permission,
        scope: { cluster: piece.clusterId, craft: fromDisplayId('craft', piece.craft) },
      });
      if (piece.isSynthetic !== authority.context.isSynthetic) {
        throw new HubError('HUB.UNKNOWN_PIECE');
      }
      return {
        piece,
        pieceId: fromDisplayId('piece', ref),
        authority: permission === 'hub.view' ? authority : notAsTest(authority),
      };
    },

    /** One person at a time works on a piece: its intake, its inspections, its box, its leaving. */
    alone: (tx: Tx, pieceId: string) =>
      tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [pieceId]),

    view: async (pieceId: string): Promise<HubPieceView> => {
      const row = await intakeOf(pool, pieceId);
      const [view] = row === undefined ? [] : await hubPieces(pool, [row]);
      if (view === undefined) throw new HubError('HUB.NOT_RECEIVED');
      return view;
    },

    audited: (
      tx: Tx,
      authority: Authority,
      what: readonly ['hub_item' | 'hub_bin' | 'hub_exception' | 'hub_standard', string],
      action: string,
      change: Parameters<typeof writeAudit>[2]['change'],
    ) =>
      writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: what[0],
        entityId: what[1],
        action,
        change,
      }),
  };
}

/**
 * Puts something on the queue that a person must settle (DM-09 §11). Why it was raised restates its
 * kind and nothing else; who settles it is never the one it belongs to, which the row refuses.
 */
export async function raise(
  tx: Tx,
  authority: Authority,
  input: {
    readonly exception?: string;
    readonly hub: string;
    readonly kind: HubExceptionKind;
    readonly subjectKind: 'piece' | 'batch' | 'none';
    readonly subject: string;
    readonly detail: string;
    readonly owner: string;
    readonly at: Date;
    readonly dueAt?: Date;
  },
): Promise<string> {
  const id = input.exception ?? newUuidV7();
  const reason = `HUB.${input.kind.toUpperCase()}`;
  await tx.query(
    `INSERT INTO app.hub_exception (hub_exception_id, hub_id, kind, subject_kind, subject_ref,
       raised_reason, detail, owner_principal, sla_due_at, raised_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      id,
      input.hub,
      input.kind,
      input.subjectKind,
      input.subject,
      reason,
      input.detail,
      input.owner,
      input.dueAt ?? new Date(input.at.getTime() + SETTLE_WITHIN_MS),
      input.at,
    ],
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'hub_exception',
    entityId: id,
    action: 'raised',
    change: {
      kind: 'create',
      after: { kind: input.kind, subject_id: input.subject, reason_code: reason },
    },
  });
  return id;
}
