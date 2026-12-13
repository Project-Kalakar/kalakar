import { writeAudit } from '@kalakar/audit';
import type { PieceLocation, PieceState } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import {
  BatchDispatched,
  ItemDispatched,
  ItemReceived,
  PieceLocationChanged,
  QCFailed,
  QCPassed,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { FORM, SERVICE } from '../application/deps.js';
import { moveState } from '../application/lifecycle.js';
import { recorderAuthority } from './subjects.js';

/**
 * Moves a piece along the location axis and says so (DM-06 §04). The schema's own matrix refuses a
 * move it does not hold. Never a commercial outcome: the state is untouched.
 */
export async function moveLocation(
  tx: Tx,
  envelope: Envelope,
  piece: { readonly id: string; readonly ref: string },
  from: PieceLocation,
  to: PieceLocation,
): Promise<void> {
  const authority = recorderAuthority(envelope);
  await tx.query('UPDATE app.piece SET location = $2 WHERE piece_id = $1', [piece.id, to]);
  await writeOutbox(
    tx,
    FORM,
    PieceLocationChanged.topic,
    PieceLocationChanged.create({
      aggregateId: piece.ref,
      context: authority.context,
      occurredAt: new Date(envelope.occurred_at),
      payload: { piece_ref: piece.ref, from_location: from, to_location: to },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'piece',
    entityId: piece.ref,
    action: 'moved',
    change: { kind: 'update', before: { location: from }, after: { location: to } },
  });
}

/**
 * DM-06 §13 and DM-08 §12: a batch left its cluster, so every piece on it is on the road to the hub.
 * A piece no longer with its maker has been moved by something later (the hub's intake is another
 * topic, and may be read first), so it stays where that put it.
 */
export function leftOnBatch(pool: Pool): Consumer {
  return consumer({
    group: 'piece.batch_departure',
    topic: BatchDispatched.topic,
    eventTypes: [BatchDispatched.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const refs = BatchDispatched.read(envelope).lines.map((line) => line.piece_ref);
      const { rows } = await tx.query<{ piece_id: string; display_id: string }>(
        `SELECT piece_id, display_id FROM app.piece
          WHERE piece_id = ANY($1::uuid[]) AND location = 'with_artisan' AND is_synthetic = $2
          ORDER BY piece_id FOR UPDATE`,
        [refs.map((ref) => fromDisplayId('piece', ref)), envelope.is_synthetic],
      );
      for (const { piece_id: id, display_id: ref } of rows) {
        await moveLocation(tx, envelope, { id, ref }, 'with_artisan', 'in_transit_inbound');
      }
    },
  });
}

/**
 * How a piece comes to be at the hub, from wherever its record says it is: DM-06 §04's matrix holds no
 * shorter way, and the steps before may still be on another topic, unread.
 */
const TO_THE_HUB: Readonly<Record<PieceLocation, readonly PieceLocation[]>> = {
  with_artisan: ['in_transit_inbound', 'at_hub'],
  in_transit_inbound: ['at_hub'],
  at_hub: [],
  with_courier: ['at_hub'],
  with_customer: ['in_transit_return', 'at_hub'],
  in_transit_return: ['at_hub'],
  unknown: ['at_hub'],
};

interface HubRow {
  piece_id: string;
  display_id: string;
  location: PieceLocation;
  state: PieceState;
}

/** The piece a hub's event is about, locked; none when it is another kind of account's. */
async function pieceOf(tx: Tx, envelope: Envelope): Promise<HubRow | undefined> {
  const { rows } = await tx.query<HubRow>(
    `SELECT piece_id, display_id, location, state FROM app.piece
      WHERE piece_id = $1 AND is_synthetic = $2 FOR UPDATE`,
    [fromDisplayId('piece', envelope.aggregate_id), envelope.is_synthetic],
  );
  return rows[0];
}

async function bringToHub(tx: Tx, envelope: Envelope, piece: HubRow): Promise<void> {
  let from = piece.location;
  for (const to of TO_THE_HUB[piece.location]) {
    await moveLocation(tx, envelope, { id: piece.piece_id, ref: piece.display_id }, from, to);
    from = to;
  }
}

/**
 * How a piece found to be beyond rework is rejected, from wherever it stands in the shop: a listed one
 * is taken off it first (DM-06 §03's own two steps). A sold one is the order's to settle (ENG-01,
 * stage 3), and a draft was never offered.
 */
const TO_REJECTED: Readonly<Partial<Record<PieceState, readonly PieceState[]>>> = {
  listed: ['documented', 'rejected'],
  documented: ['rejected'],
  in_fulfilment: ['rejected'],
};

/**
 * DM-06 §13 and DM-09 §12: the hub's word on a piece. Received, it is at the hub, and has been held by
 * us for good (D-25): DM-08 would say so on a batch's arrival, which would mark a piece missing from
 * the carton too (decision 0073). Inspected, it is certainly there, and beyond rework it is rejected.
 * Handed to a courier, it is on its way, and a piece in fulfilment is dispatched.
 */
export function atTheHub(pool: Pool): Consumer {
  return consumer({
    group: 'piece.hub_record',
    topic: ItemReceived.topic,
    eventTypes: [
      ItemReceived.eventType,
      QCPassed.eventType,
      QCFailed.eventType,
      ItemDispatched.eventType,
    ],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const piece = await pieceOf(tx, envelope);
      if (piece === undefined) return;
      const context = recorderAuthority(envelope).context;
      if (envelope.event_type === ItemDispatched.eventType) {
        ItemDispatched.read(envelope);
        await bringToHub(tx, envelope, piece);
        const it = { id: piece.piece_id, ref: piece.display_id };
        await moveLocation(tx, envelope, it, 'at_hub', 'with_courier');
        if (piece.state === 'in_fulfilment') {
          await moveState(tx, piece, 'in_fulfilment', 'dispatched', null, context);
        }
        return;
      }
      await bringToHub(tx, envelope, piece);
      if (envelope.event_type !== QCFailed.eventType) return;
      const failed = QCFailed.read(envelope);
      if (failed.verdict !== 'failed_major') return;
      let from = piece.state;
      for (const to of TO_REJECTED[piece.state] ?? []) {
        const reason = to === 'rejected' ? failed.reason_code : null;
        await moveState(tx, piece, from, to, reason, context);
        from = to;
      }
      if (from !== 'rejected') return;
      await writeAudit(tx, FORM, {
        ...recorderAuthority(envelope),
        serviceId: SERVICE,
        entityType: 'piece',
        entityId: piece.display_id,
        action: 'rejected',
        change: {
          kind: 'update',
          before: { state: piece.state, reason_code: null },
          after: { state: 'rejected', reason_code: failed.reason_code },
        },
      });
    },
  });
}
