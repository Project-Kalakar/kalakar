import { writeAudit } from '@kalakar/audit';
import type { PieceLocation } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import { BatchDispatched, PieceLocationChanged, type Envelope } from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { FORM, SERVICE } from '../application/deps.js';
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
