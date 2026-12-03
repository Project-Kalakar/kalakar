import type { Pool } from '@kalakar/db';
import { consumer, formOf, type Consumer } from '@kalakar/outbox';

/**
 * Records `AuditRecorded` from every service and engine (DM-17 §03): the dedup row, and on a first
 * delivery one call to the schema's own write path. It takes the retention class and the form of the
 * ID from the registry, never from the producer, and computes the leaf over what it stores.
 *
 * A second delivery is refused by the dedup row, and, after that is purged, by the record's own key.
 * An action no producer registered is refused: the event is retried and then parked, never lost.
 */
export function ingest(pool: Pool): Consumer {
  return consumer({
    group: 'audit.ingest',
    topic: 'kalakar.platform.audit.v1',
    eventTypes: ['AuditRecorded'],
    pool,
    form: formOf('kalakar_audit'),
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      await tx.query('SELECT app.ingest_audit($1::jsonb)', [JSON.stringify(envelope)]);
    },
  });
}
