import type { Pool } from '@kalakar/db';
import { BatchReconciled } from '@kalakar/events';
import { fromDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority } from '@kalakar/permissions';
import { FORM } from '../application/deps.js';
import { raise } from '../application/shared.js';
import { HubError } from '../domain/errors.js';

/**
 * DM-09 §12 and §14: a batch was reconciled, so whatever it says arrived and the hub never booked in
 * goes on the queue, for whoever finished the reconciliation. A line that stayed missing is not here
 * to be booked in. `BatchArrived` needs no copy: the list of what to expect stays with Logistics,
 * which is asked for it (DM-09 §01: "a second copy is a second thing that can drift").
 */
export function bookedIn(pool: Pool): Consumer {
  return consumer({
    group: 'hub.batch_projection',
    topic: BatchReconciled.topic,
    eventTypes: [BatchReconciled.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      const batch = BatchReconciled.read(envelope);
      const expected = batch.lines.filter(
        ({ outcome, settled }) => outcome !== 'missing' || settled === 'resolved',
      );
      if (expected.length === 0) return;
      const { rows: booked } = await tx.query<{ piece_ref: string }>(
        'SELECT piece_ref FROM app.intake_record WHERE piece_id = ANY($1::uuid[])',
        [expected.map((line) => fromDisplayId('piece', line.piece_ref))],
      );
      const here = new Set(booked.map(({ piece_ref: piece }) => piece));
      const absent = expected.filter((line) => !here.has(line.piece_ref));
      if (absent.length === 0) return;
      // The hub that received the rest of the batch; otherwise the one hub there is.
      const { rows: hubs } = await tx.query<{ hub_id: string }>(
        `SELECT h.hub_id FROM app.hub h WHERE h.is_active
          ORDER BY (SELECT count(*) FROM app.intake_record i
                     WHERE i.hub_id = h.hub_id AND i.batch_ref = $1) DESC, h.hub_code LIMIT 1`,
        [batch.batch_ref],
      );
      const [hub] = hubs;
      if (hub === undefined) throw new HubError('HUB.NO_HUB');
      const authority = systemAuthority('system:hub.recorder', 'hub.record', {
        correlationId: envelope.correlation_id,
        causedBy: { event_id: envelope.event_id },
        isSynthetic: envelope.is_synthetic,
      });
      for (const line of absent) {
        await raise(tx, authority, {
          hub: hub.hub_id,
          kind: 'intake_mismatch',
          subjectKind: 'piece',
          subject: line.piece_ref,
          detail: `${batch.batch_ref} says this piece arrived; it was never booked in.`,
          owner: envelope.actor,
          at: new Date(envelope.occurred_at),
        });
      }
    },
  });
}
