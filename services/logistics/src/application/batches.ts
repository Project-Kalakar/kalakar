import { TRANSPORT_MODES, type BatchState, type LogisticsContract } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { BatchArrived, BatchDispatched, BatchSealed, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Caller } from '@kalakar/permissions';
import { addDays, indiaDay } from '../domain/days.js';
import { LogisticsError } from '../domain/errors.js';
import { travelOf } from '../domain/travel.js';
import { FORM, type LogisticsDeps } from './deps.js';
import { villageLeg } from './tracking.js';
import {
  UNSEALED,
  paidOrders,
  stopped,
  batchOut,
  codesFor,
  desk,
  fromBatch,
  lineRefs,
  linesOf,
  move,
  text,
  type BatchRow,
} from './shared.js';

/** DM-00 §07: a device time more than 72 hours from the server's is refused, never clamped. */
const SKEW_WINDOW_MS = 72 * 60 * 60 * 1000;
/** The same 72 hours, as days: a departure older than that could not be dispatched honestly. */
const LATE_DAYS = 3;
const MOST = 500;
const MOST_GRAMS = 2_147_483_647;
/** A batch whose objects are still on their way to being accounted for. */
const UNSETTLED: readonly BatchState[] = [
  'draft',
  'open',
  'sealed',
  'dispatched',
  'in_transit',
  'arrived',
  'reconciling',
  'disputed',
];

/**
 * A batch from its planned departure to the hub's door (task 2.02, DM-08 §04–§05). It takes a
 * departure, then pieces against their signed receipts; sealing freezes the list, and what left and
 * when it arrived follow. Each step is recorded with who did it, and published once.
 */
export function batches(
  deps: LogisticsDeps,
): Pick<
  LogisticsContract,
  | 'batches'
  | 'viewBatch'
  | 'travelCandidates'
  | 'batchCodes'
  | 'createBatch'
  | 'openBatch'
  | 'abandonBatch'
  | 'addLine'
  | 'removeLine'
  | 'sealBatch'
  | 'dispatchBatch'
  | 'confirmTransit'
  | 'recordArrival'
> {
  const { pool, now, writer, batchFor, lock, audited, view, detail } = desk(deps);

  /** A step that only moves the state: sent again once it is done, it changes nothing. */
  const step = async (
    caller: Caller,
    batch: string,
    permission: 'batch.create' | 'batch.dispatch',
    from: BatchState,
    to: BatchState,
    action: string,
  ) => {
    const { row, authority } = await batchFor(caller, batch, permission);
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const current = await lock(tx, row.batch_id);
      if (current.state === to) return;
      if (current.state !== from) throw new LogisticsError('LOGISTICS.WRONG_STATE');
      await move(tx, row.batch_id, to);
      await audited(tx, authority, row.batch_ref, action, {
        kind: 'update',
        before: { state: from },
        after: { state: to },
      });
    });
    return view(batch);
  };

  return {
    async batches(caller, clusterId) {
      if (clusterId !== null && !isUuidV7(clusterId)) {
        throw new LogisticsError('LOGISTICS.UNKNOWN_CLUSTER');
      }
      await authorise(deps.access(), {
        caller,
        permission: 'batch.view',
        ...(clusterId === null ? {} : { scope: { cluster: clusterId } }),
      });
      const { rows } = await pool.query<BatchRow>(
        `${fromBatch} WHERE $1::uuid IS NULL OR b.cluster_id = $1
          ORDER BY d.departure_date DESC, b.batch_id DESC LIMIT ${String(MOST)}`,
        [clusterId],
      );
      return rows.map(batchOut);
    },

    async viewBatch(caller, batch) {
      const { authority } = await batchFor(caller, batch, 'batch.view');
      return detail(batch, authority.context.isSynthetic);
    },

    async travelCandidates(caller, batch) {
      const { row, authority } = await batchFor(caller, batch, 'batch.view');
      const cluster = { clusterId: row.cluster_id, synthetic: authority.context.isSynthetic };
      const found = await deps.pieces().inVillage(cluster.clusterId, cluster);
      const { rows } = await pool.query<{ piece_ref: string }>(
        `SELECT m.piece_ref FROM app.manifest_line m JOIN app.batch b USING (batch_id)
          WHERE m.piece_ref = ANY($1::text[]) AND b.state = ANY($2::text[])`,
        [found.map(({ piece }) => piece), UNSETTLED],
      );
      const taken = new Set(rows.map(({ piece_ref: piece }) => piece));
      const orders = await paidOrders(deps, found, cluster.synthetic);
      return found.filter(
        (piece) =>
          !taken.has(piece.piece) &&
          travelOf(piece, cluster, orders.has(piece.piece)).refusal === null,
      );
    },

    async batchCodes(caller) {
      return codesFor(await authorise(deps.access(), { caller, permission: 'batch.view' }));
    },

    async createBatch(caller, input) {
      if (
        !isUuidV7(input.batchId) ||
        !isUuidV7(input.departure) ||
        !TRANSPORT_MODES.includes(input.transportMode)
      ) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const carrierNote = text(input.carrierNote, 500);
      const { rows: slots } = await pool.query<{ cluster_id: string }>(
        'SELECT cluster_id FROM app.batch_departure WHERE batch_departure_id = $1',
        [input.departure],
      );
      const clusterId = slots[0]?.cluster_id;
      if (clusterId === undefined) {
        await authorise(deps.access(), { caller, permission: 'batch.create' });
        throw new LogisticsError('LOGISTICS.UNKNOWN_DEPARTURE');
      }
      const authority = await writer(caller, 'batch.create', clusterId);
      const batch = toDisplayId('batch', input.batchId as Id<'batch'>);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        // The calendar and a batch take turns on a cluster's departures (calendar.ts).
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [clusterId]);
        const { rowCount } = await tx.query('SELECT 1 FROM app.batch WHERE batch_id = $1', [
          input.batchId,
        ]);
        if (rowCount !== 0) return;
        const { rows } = await tx.query<{ status: string; day: string }>(
          `SELECT status, departure_date::text AS day FROM app.batch_departure
            WHERE batch_departure_id = $1 FOR UPDATE`,
          [input.departure],
        );
        const slot = rows[0];
        if (slot === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_DEPARTURE');
        if (slot.status === 'suppressed') throw new LogisticsError('LOGISTICS.CLUSTER_CLOSED');
        if (slot.status === 'used') throw new LogisticsError('LOGISTICS.DEPARTURE_TAKEN');
        if (slot.day < addDays(indiaDay(now()), -LATE_DAYS)) {
          throw new LogisticsError('LOGISTICS.DEPARTURE_PAST');
        }
        await tx.query(
          `INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id,
             transport_mode, carrier_note) VALUES ($1, $2, $3, $4, $5, $6)`,
          [input.batchId, batch, clusterId, input.departure, input.transportMode, carrierNote],
        );
        await tx.query(
          "UPDATE app.batch_departure SET status = 'used' WHERE batch_departure_id = $1",
          [input.departure],
        );
        await audited(tx, authority, batch, 'created', {
          kind: 'create',
          after: {
            cluster_id: clusterId,
            departure_date: slot.day,
            transport_mode: input.transportMode,
          },
        });
      });
      const saved = await view(batch);
      if (
        saved.departure !== input.departure ||
        saved.transportMode !== input.transportMode ||
        saved.carrierNote !== carrierNote
      ) {
        throw new LogisticsError('LOGISTICS.CONFLICT');
      }
      return saved;
    },

    openBatch: (caller, batch) => step(caller, batch, 'batch.create', 'draft', 'open', 'opened'),

    async abandonBatch(caller, { batch, reasonCode }) {
      const { row, authority } = await batchFor(caller, batch, 'batch.create');
      if (!codesFor(authority).batch.includes(reasonCode)) {
        throw new LogisticsError('LOGISTICS.CODE_UNKNOWN');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'cancelled') return;
        if (!UNSEALED.includes(current.state)) throw new LogisticsError('LOGISTICS.WRONG_STATE');
        await move(tx, row.batch_id, 'cancelled', ', terminal_reason = $3', [reasonCode]);
        await audited(tx, authority, row.batch_ref, 'abandoned', {
          kind: 'update',
          before: { state: current.state, reason_code: null },
          after: { state: 'cancelled', reason_code: reasonCode },
        });
      });
      return view(batch);
    },

    async addLine(caller, input) {
      if (
        !isUuidV7(input.line) ||
        !isDisplayId('piece', input.piece) ||
        !Number.isSafeInteger(input.weightG) ||
        input.weightG < 1 ||
        input.weightG > MOST_GRAMS
      ) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const receiptRef = text(input.receiptRef, 100);
      const { row, authority } = await batchFor(caller, input.batch, 'batch.create');
      const cluster = { clusterId: row.cluster_id, synthetic: authority.context.isSynthetic };
      const pieceId = fromDisplayId('piece', input.piece);
      const [piece] = await deps.pieces().pieces([input.piece]);
      const orders = await paidOrders(deps, piece === undefined ? [] : [piece], cluster.synthetic);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        const earlier = (await linesOf(tx, row.batch_id)).find(
          (line) => line.manifest_line_id === input.line || line.piece_id === pieceId,
        );
        if (earlier !== undefined) {
          if (
            earlier.manifest_line_id === input.line &&
            earlier.piece_id === pieceId &&
            earlier.declared_weight_g === input.weightG &&
            earlier.receipt_ref === receiptRef
          ) {
            return;
          }
          throw new LogisticsError('LOGISTICS.ALREADY_ON_BATCH');
        }
        if (current.state !== 'open') throw new LogisticsError('LOGISTICS.NOT_OPEN');
        const travel = travelOf(piece, cluster, orders.has(input.piece));
        if (travel.refusal !== null) throw new LogisticsError(travel.refusal);
        if (piece === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_PIECE');
        // One object is on one batch: two people adding it to two batches take turns on the piece.
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [pieceId]);
        const { rowCount } = await tx.query(
          `SELECT 1 FROM app.manifest_line m JOIN app.batch b USING (batch_id)
            WHERE m.piece_id = $1 AND b.state = ANY($2::text[]) LIMIT 1`,
          [pieceId, UNSETTLED],
        );
        if (rowCount !== 0) throw new LogisticsError('LOGISTICS.ON_ANOTHER_BATCH');
        await tx.query(
          `INSERT INTO app.manifest_line (manifest_line_id, batch_id, piece_id, piece_ref,
             line_kind, artisan_id, declared_weight_g, receipt_ref,order_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8,$9)`,
          [
            input.line,
            row.batch_id,
            pieceId,
            input.piece,
            travel.kind,
            fromDisplayId('artisan', piece.artisan),
            input.weightG,
            receiptRef,
            orders.get(input.piece) ?? null,
          ],
        );
        await audited(tx, authority, row.batch_ref, 'line_added', {
          kind: 'create',
          after: {
            line_id: input.line,
            piece_id: input.piece,
            line_kind: travel.kind,
            declared_weight_g: input.weightG.toString(),
          },
        });
      });
      return detail(input.batch, cluster.synthetic);
    },

    async removeLine(caller, { batch, line }) {
      if (!isUuidV7(line)) throw new LogisticsError('LOGISTICS.UNKNOWN_LINE');
      const { row, authority } = await batchFor(caller, batch, 'batch.create');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (!UNSEALED.includes(current.state)) throw new LogisticsError('LOGISTICS.SEALED');
        const { rows } = await tx.query<{ piece_ref: string }>(
          `DELETE FROM app.manifest_line WHERE manifest_line_id = $1 AND batch_id = $2
           RETURNING piece_ref`,
          [line, row.batch_id],
        );
        const [gone] = rows;
        if (gone === undefined) throw new LogisticsError('LOGISTICS.UNKNOWN_LINE');
        await audited(tx, authority, row.batch_ref, 'line_removed', {
          kind: 'delete',
          before: { line_id: line, piece_id: gone.piece_ref },
        });
      });
      return detail(batch, authority.context.isSynthetic);
    },

    async sealBatch(caller, batch) {
      const { row, authority } = await batchFor(caller, batch, 'batch.seal');
      const cluster = { clusterId: row.cluster_id, synthetic: authority.context.isSynthetic };
      // DM-08 §12: a piece retired since it was added must not travel, so each is asked again.
      const asked = await linesOf(pool, row.batch_id);
      const answers = await deps.pieces().pieces(asked.map((line) => line.piece_ref));
      const orders = await paidOrders(deps, answers, cluster.synthetic);
      const pieces = new Map(answers.map((piece) => [piece.piece, piece]));
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'sealed') return;
        if (current.state !== 'open') throw new LogisticsError('LOGISTICS.WRONG_STATE');
        const lines = await linesOf(tx, row.batch_id);
        if (lines.length === 0) throw new LogisticsError('LOGISTICS.EMPTY');
        for (const line of lines) {
          // A line added while the pieces were being asked about was not asked about.
          if (!asked.some((one) => one.manifest_line_id === line.manifest_line_id)) {
            throw new LogisticsError('LOGISTICS.CHANGED_MEANWHILE');
          }
          if (stopped(line, pieces.get(line.piece_ref), cluster, orders) !== null) {
            throw new LogisticsError('LOGISTICS.PIECE_STOPPED');
          }
        }
        await move(tx, row.batch_id, 'sealed', ', sealed_at = $3', [now()]);
        await writeOutbox(
          tx,
          FORM,
          BatchSealed.topic,
          BatchSealed.create({
            aggregateId: row.batch_ref,
            context: authority.context,
            payload: {
              batch_ref: row.batch_ref,
              cluster_ref: row.cluster_id,
              departure_date: row.departure_date,
              line_count: lines.length,
              lines: lineRefs(lines),
            },
          }),
        );
        await audited(tx, authority, row.batch_ref, 'sealed', {
          kind: 'update',
          before: { state: 'open', line_count: null },
          after: { state: 'sealed', line_count: lines.length.toString() },
        });
      });
      return view(batch);
    },

    async dispatchBatch(caller, { batch, device }) {
      if (Number.isNaN(device.occurredAt.getTime()) || Number.isNaN(device.clockAt.getTime())) {
        throw new LogisticsError('LOGISTICS.BAD_ENTRY');
      }
      const { row, authority } = await batchFor(caller, batch, 'batch.dispatch');
      const server = now();
      // The phone's clock is measured when it sends; the departure is its own time, corrected.
      const offsetMs = device.clockAt.getTime() - server.getTime();
      const dispatchedAt = new Date(device.occurredAt.getTime() - offsetMs);
      if (
        [dispatchedAt, device.occurredAt].some(
          (at) => Math.abs(at.getTime() - server.getTime()) > SKEW_WINDOW_MS,
        )
      ) {
        throw new LogisticsError('LOGISTICS.SKEW_EXCEEDED');
      }
      const cluster = (await deps.clusters().clusters()).find(({ id }) => id === row.cluster_id);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'dispatched') return;
        if (current.state !== 'sealed') throw new LogisticsError('LOGISTICS.WRONG_STATE');
        // recorded_at becomes the moment this departure was recorded: DM-08 measures the phone's
        // time against it, and a batch is opened days before it leaves (R-0027). When the batch was
        // made is in its ID and its audit trail.
        await move(
          tx,
          row.batch_id,
          'dispatched',
          `, dispatched_at = $3, dispatch_client_occurred_at = $4, dispatch_clock_offset_ms = $5,
             observation_confidence = 'reported', recorded_at = $6`,
          [dispatchedAt, device.occurredAt, offsetMs, server],
        );
        await villageLeg(tx, {
          batchId: row.batch_id,
          status: 'left_cluster',
          cluster: cluster?.name ?? null,
          occurredAt: dispatchedAt,
        });
        await writeOutbox(
          tx,
          FORM,
          BatchDispatched.topic,
          BatchDispatched.create({
            aggregateId: row.batch_ref,
            context: authority.context,
            occurredAt: dispatchedAt,
            clientOccurredAt: device.occurredAt,
            payload: {
              batch_ref: row.batch_ref,
              cluster_ref: row.cluster_id,
              transport_mode: current.transport_mode,
              dispatched_at: rfc3339(dispatchedAt),
              clock_offset_ms: offsetMs,
              lines: lineRefs(await linesOf(tx, row.batch_id)),
            },
          }),
        );
        await audited(tx, authority, row.batch_ref, 'dispatched', {
          kind: 'update',
          before: { state: 'sealed', dispatched_at: null },
          after: { state: 'dispatched', dispatched_at: rfc3339(dispatchedAt) },
        });
      });
      return view(batch);
    },

    confirmTransit: (caller, batch) =>
      step(caller, batch, 'batch.dispatch', 'dispatched', 'in_transit', 'in_transit'),

    async recordArrival(caller, batch) {
      const { row, authority } = await batchFor(caller, batch, 'batch.reconcile');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const current = await lock(tx, row.batch_id);
        if (current.state === 'arrived') return;
        if (current.state !== 'dispatched' && current.state !== 'in_transit') {
          throw new LogisticsError('LOGISTICS.WRONG_STATE');
        }
        // DM-08's matrix holds dispatched → in transit → arrived, and no shorter way.
        if (current.state === 'dispatched') await move(tx, row.batch_id, 'in_transit');
        const arrivedAt = now();
        await move(tx, row.batch_id, 'arrived', ', arrived_at = $3', [arrivedAt]);
        await villageLeg(tx, {
          batchId: row.batch_id,
          status: 'arrived_at_hub',
          cluster: null,
          occurredAt: arrivedAt,
        });
        await writeOutbox(
          tx,
          FORM,
          BatchArrived.topic,
          BatchArrived.create({
            aggregateId: row.batch_ref,
            context: authority.context,
            occurredAt: arrivedAt,
            payload: {
              batch_ref: row.batch_ref,
              cluster_ref: row.cluster_id,
              arrived_at: rfc3339(arrivedAt),
              lines: lineRefs(await linesOf(tx, row.batch_id)),
            },
          }),
        );
        await audited(tx, authority, row.batch_ref, 'arrived', {
          kind: 'update',
          before: { state: current.state },
          after: { state: 'arrived' },
        });
      });
      return view(batch);
    },
  };
}
