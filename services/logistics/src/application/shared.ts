import { writeAudit } from '@kalakar/audit';
import {
  BATCH_REASON_CODES,
  DISCREPANCY_REASON_CODES,
  SHIPMENT_REASON_CODES,
  SYNTHETIC_BATCH_CODES,
  SYNTHETIC_DISCREPANCY_CODES,
  SYNTHETIC_SHIPMENT_CODES,
  type BatchDetail,
  type BatchState,
  type BatchView,
  type DiscrepancyView,
  type FreightView,
  type ManifestLineView,
  type TravelPiece,
} from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import {
  authorise,
  type AccessRequest,
  type Authority,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { LogisticsError } from '../domain/errors.js';
import { travelOf } from '../domain/travel.js';
import { FORM, SERVICE, type LogisticsDeps } from './deps.js';

export type Reader = Pick<Tx, 'query'>;
type How = Omit<AccessRequest, 'caller' | 'permission' | 'scope'>;

/** States the manifest can still change in; after them the batch is evidence (DM-08 §05). */
export const UNSEALED: readonly BatchState[] = ['draft', 'open'];

export interface BatchRow {
  batch_id: string;
  batch_ref: string;
  cluster_id: string;
  batch_departure_id: string;
  departure_date: string;
  state: BatchState;
  terminal_reason: string | null;
  transport_mode: BatchView['transportMode'];
  carrier_note: string;
  manifest_line_count: number;
  open_discrepancy_count: number;
  freight_total_minor: bigint;
  sealed_at: Date | null;
  dispatched_at: Date | null;
  arrived_at: Date | null;
  reconciled_at: Date | null;
  closed_at: Date | null;
}

export interface LineRow {
  manifest_line_id: string;
  piece_id: string;
  piece_ref: string;
  line_kind: ManifestLineView['kind'];
  order_id: string | null;
  artisan_id: string;
  declared_weight_g: number;
  receipt_ref: string;
  added_at: Date;
  arrival_outcome: ManifestLineView['outcome'];
  arrived_at: Date | null;
  arrival_note: string | null;
  freight_share_minor: bigint | null;
}

// Only a paid allocation can move village stock. Ask Order before taking batch locks.
export async function paidOrders(
  deps: LogisticsDeps,
  pieces: readonly TravelPiece[],
  synthetic: boolean,
) {
  const orders = new Map<string, string>();
  for (const p of pieces) {
    if (
      p.isSynthetic !== synthetic ||
      p.stockPosture !== 'village_held' ||
      (p.state !== 'sold' && p.state !== 'in_fulfilment')
    )
      continue;
    const order = await deps.paidOrder?.(p.piece, synthetic);
    if (order !== undefined && order !== null) orders.set(p.piece, fromDisplayId('order', order));
  }
  return orders;
}

export function stopped(
  line: LineRow,
  piece: TravelPiece | undefined,
  cluster: { clusterId: string; synthetic: boolean },
  orders: ReadonlyMap<string, string>,
) {
  const order = orders.get(line.piece_ref) ?? null;
  const travel = travelOf(piece, cluster, order !== null);
  return (
    travel.refusal ??
    (line.order_id !== order || travel.kind !== line.line_kind
      ? ('LOGISTICS.SOLD_NEEDS_ORDER' as const)
      : null)
  );
}

export interface DiscrepancyRow {
  discrepancy_id: string;
  batch_id: string;
  batch_ref: string;
  cluster_id: string;
  manifest_line_id: string | null;
  kind: DiscrepancyView['kind'];
  found: string;
  raised_reason: string;
  owner_principal: string;
  sla_due_at: Date;
  status: DiscrepancyView['status'];
  resolution_reason: string | null;
  resolved_by: string | null;
  resolved_at: Date | null;
  loss_minor: bigint | null;
  raised_at: Date;
}

interface FreightRow {
  inbound_freight_id: string;
  cost_kind: FreightView['kind'];
  amount_minor: bigint;
  vendor_note: string;
  document_ref: string;
  recorded_by: string;
  recorded_at: Date;
}

export const fromBatch = `SELECT b.batch_id, b.batch_ref, b.cluster_id, b.batch_departure_id,
  d.departure_date::text AS departure_date, b.state, b.terminal_reason, b.transport_mode,
  b.carrier_note, b.manifest_line_count, b.open_discrepancy_count, b.freight_total_minor,
  b.sealed_at, b.dispatched_at, b.arrived_at, b.reconciled_at, b.closed_at
  FROM app.batch b JOIN app.batch_departure d USING (batch_departure_id)`;
const fromLine = `SELECT manifest_line_id, piece_id, piece_ref, line_kind, order_id, artisan_id,
  declared_weight_g, receipt_ref, added_at, arrival_outcome, arrived_at, arrival_note,
  freight_share_minor FROM app.manifest_line`;
export const fromDiscrepancy = `SELECT x.discrepancy_id, x.batch_id, b.batch_ref, b.cluster_id,
  x.manifest_line_id, x.kind, COALESCE(m.piece_ref, x.unexpected_piece_ref) AS found,
  x.raised_reason, x.owner_principal, x.sla_due_at, x.status, x.resolution_reason, x.resolved_by,
  x.resolved_at, x.loss_minor, x.raised_at
  FROM app.discrepancy x JOIN app.batch b ON b.batch_id = x.batch_id
  LEFT JOIN app.manifest_line m ON m.manifest_line_id = x.manifest_line_id`;

export const batchOut = (row: BatchRow): BatchView => ({
  batch: row.batch_ref,
  clusterId: row.cluster_id,
  departure: row.batch_departure_id,
  departureDate: row.departure_date,
  state: row.state,
  reasonCode: row.terminal_reason,
  transportMode: row.transport_mode,
  carrierNote: row.carrier_note,
  lineCount: row.manifest_line_count,
  openDiscrepancies: row.open_discrepancy_count,
  freightMinor: row.freight_total_minor.toString(),
  sealedAt: row.sealed_at,
  dispatchedAt: row.dispatched_at,
  arrivedAt: row.arrived_at,
  reconciledAt: row.reconciled_at,
  closedAt: row.closed_at,
});

export const discrepancyOut = (row: DiscrepancyRow): DiscrepancyView => ({
  discrepancy: row.discrepancy_id,
  batch: row.batch_ref,
  line: row.manifest_line_id,
  kind: row.kind,
  found: row.found,
  reasonCode: row.raised_reason,
  owner: row.owner_principal,
  dueAt: row.sla_due_at,
  status: row.status,
  resolutionReason: row.resolution_reason,
  resolvedBy: row.resolved_by,
  resolvedAt: row.resolved_at,
  lossMinor: row.loss_minor?.toString() ?? null,
  raisedAt: row.raised_at,
});

/** The codes this authority may use: the written ones, and the synthetic ones in tests. */
export function codesFor(authority: Authority) {
  const synthetic = authority.context.isSynthetic;
  return {
    batch: [...BATCH_REASON_CODES, ...(synthetic ? SYNTHETIC_BATCH_CODES : [])],
    discrepancy: [...DISCREPANCY_REASON_CODES, ...(synthetic ? SYNTHETIC_DISCREPANCY_CODES : [])],
    shipment: [...SHIPMENT_REASON_CODES, ...(synthetic ? SYNTHETIC_SHIPMENT_CODES : [])],
    synthetic,
  };
}

/** What a person typed, trimmed, within a length a screen can show. */
export function text(value: string, most: number): string {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.length > most) throw new LogisticsError('LOGISTICS.BAD_ENTRY');
  return trimmed;
}

export const linesOf = async (db: Reader, batchId: string): Promise<readonly LineRow[]> =>
  (
    await db.query<LineRow>(`${fromLine} WHERE batch_id = $1 ORDER BY added_at, manifest_line_id`, [
      batchId,
    ])
  ).rows;

/** A batch's lines as the batch topic names them. */
export const lineRefs = (lines: readonly LineRow[]) =>
  lines.map((line) => ({
    line_ref: line.manifest_line_id,
    piece_ref: line.piece_ref,
    line_kind: line.line_kind,
  }));

/** Changes a batch's state, for a state the caller has read under the row's lock. */
export const move = (
  tx: Tx,
  batchId: string,
  to: BatchState,
  set = '',
  values: readonly unknown[] = [],
) =>
  tx.query(`UPDATE app.batch SET state = $2 ${set} WHERE batch_id = $1`, [batchId, to, ...values]);

/** What every step of a batch shares: finding it, asking who may act, locking it, recording it. */
export function desk(deps: LogisticsDeps) {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  const find = async (batch: string): Promise<BatchRow | undefined> => {
    if (!isDisplayId('batch', batch)) return undefined;
    const { rows } = await pool.query<BatchRow>(`${fromBatch} WHERE b.batch_id = $1`, [
      fromDisplayId('batch', batch),
    ]);
    return rows[0];
  };

  const known = async (batch: string): Promise<BatchRow> => {
    const row = await find(batch);
    if (row === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_BATCH');
    return row;
  };

  /** Permission in a cluster; where real rows live, a test account changes nothing (R-0025). */
  const writer = async (
    caller: Caller,
    permission: Permission,
    clusterId: string,
    how: How = {},
  ): Promise<Authority> => {
    const authority = await authorise(deps.access(), {
      ...how,
      caller,
      permission,
      scope: { cluster: clusterId },
    });
    if (deps.production && authority.context.isSynthetic && permission !== 'batch.view') {
      throw new LogisticsError('LOGISTICS.TEST_ACCOUNT');
    }
    return authority;
  };

  return {
    pool,
    now,
    writer,

    /** The batch and the authority to act on it; nothing is said of a batch nobody has. */
    batchFor: async (
      caller: Caller,
      batch: string,
      permission: Permission,
      how: How = {},
    ): Promise<{ readonly row: BatchRow; readonly authority: Authority }> => {
      const row = await find(batch);
      if (row === undefined) {
        await authorise(deps.access(), { ...how, caller, permission });
        throw new LogisticsError('LOGISTICS.UNKNOWN_BATCH');
      }
      return { row, authority: await writer(caller, permission, row.cluster_id, how) };
    },

    /** DM-08 §13: the row is locked before its counters are read, so two people take turns. */
    lock: async (tx: Tx, batchId: string): Promise<BatchRow> => {
      const { rows } = await tx.query<BatchRow>(
        `${fromBatch} WHERE b.batch_id = $1 FOR UPDATE OF b`,
        [batchId],
      );
      const [row] = rows;
      if (row === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_BATCH');
      return row;
    },

    audited: (
      tx: Tx,
      authority: Authority,
      batch: string,
      action: string,
      change: Parameters<typeof writeAudit>[2]['change'],
    ) =>
      writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'batch',
        entityId: batch,
        action,
        change,
      }),

    view: async (batch: string): Promise<BatchView> => batchOut(await known(batch)),

    detail: async (batch: string, synthetic: boolean): Promise<BatchDetail> => {
      const row = await known(batch);
      const [lines, discrepancies, freight] = await Promise.all([
        linesOf(pool, row.batch_id),
        pool.query<DiscrepancyRow>(
          `${fromDiscrepancy} WHERE x.batch_id = $1 ORDER BY x.raised_at, x.discrepancy_id`,
          [row.batch_id],
        ),
        pool.query<FreightRow>(
          `SELECT inbound_freight_id, cost_kind, amount_minor, vendor_note, document_ref,
                  recorded_by, recorded_at
             FROM app.inbound_freight WHERE batch_id = $1 ORDER BY recorded_at, inbound_freight_id`,
          [row.batch_id],
        ),
      ]);
      // Only while the manifest can change does it matter whether a piece may still travel.
      const open = UNSEALED.includes(row.state);
      const asked = open ? await deps.pieces().pieces(lines.map((line) => line.piece_ref)) : [];
      const orders = await paidOrders(deps, asked, synthetic);
      const pieces = new Map<string, TravelPiece>(asked.map((piece) => [piece.piece, piece]));
      const cluster = { clusterId: row.cluster_id, synthetic };
      return {
        ...batchOut(row),
        lines: lines.map((line) => ({
          line: line.manifest_line_id,
          piece: line.piece_ref,
          artisan: toDisplayId('artisan', line.artisan_id as Id<'artisan'>),
          kind: line.line_kind,
          weightG: line.declared_weight_g,
          receiptRef: line.receipt_ref,
          addedAt: line.added_at,
          outcome: line.arrival_outcome,
          checkedAt: line.arrived_at,
          note: line.arrival_note,
          freightMinor: line.freight_share_minor?.toString() ?? null,
          stopped: open ? stopped(line, pieces.get(line.piece_ref), cluster, orders) : null,
        })),
        discrepancies: discrepancies.rows.map(discrepancyOut),
        freight: freight.rows.map((cost) => ({
          freight: cost.inbound_freight_id,
          kind: cost.cost_kind,
          amountMinor: cost.amount_minor.toString(),
          vendorNote: cost.vendor_note,
          documentRef: cost.document_ref,
          recordedBy: cost.recorded_by,
          recordedAt: cost.recorded_at,
        })),
      };
    },
  };
}
