import type { Tx } from '@kalakar/db';
import { checkAgainstCatalogue, type EnvelopeDraft, type Topic } from '@kalakar/events';
import type { OutboxForm } from './form.js';

/**
 * Writes an event to the service's outbox, in the caller's transaction (plan §B1.3): it takes a
 * `Tx`, so it cannot run outside one. The state change and its event commit together or not at
 * all.
 *
 * `recorded_at` is stamped here by the database's clock (DM-00 §07). The schema then refuses a
 * topic that is not the service's own, or the audit topic for anything but `AuditRecorded`.
 */
export async function writeOutbox(
  tx: Tx,
  form: OutboxForm,
  topic: Topic,
  draft: EnvelopeDraft,
): Promise<void> {
  checkAgainstCatalogue(topic, draft.event_type, draft.aggregate_id);
  const versionColumn = form === 'standard' ? ', event_version' : '';
  const versionValue = form === 'standard' ? ', $7' : '';
  await tx.query(
    `INSERT INTO app.outbox
       (event_id, aggregate_type, aggregate_id, event_type, topic, envelope${versionColumn})
     VALUES ($1, $2, $3, $4, $5,
       $6::jsonb || jsonb_build_object('recorded_at', to_char(
         clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))${versionValue})`,
    [
      draft.event_id,
      draft.aggregate_type,
      draft.aggregate_id,
      draft.event_type,
      topic,
      JSON.stringify(draft),
      ...(form === 'standard' ? [draft.event_version] : []),
    ],
  );
}
