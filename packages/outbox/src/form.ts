/**
 * The two forms the shipped schemas give `outbox` and `processed_event`.
 *
 * - `standard`: DM-00 §15 as it stands. A row that keeps failing is `parked`; `processed_event`
 *   names its topic `topic`.
 * - `early`: DM-01, DM-02, DM-03, DM-04 and DM-05, which kept their first shape. The same row is
 *   `failed`; the outbox has no `event_version` column (the envelope carries it);
 *   `processed_event` has `event_type` and `source_topic`.
 *
 * An integration test checks every database against this.
 */
export type OutboxForm = 'standard' | 'early';

export const EARLY_FORM_DATABASES: readonly string[] = [
  'kalakar_vault',
  'kalakar_identity',
  'kalakar_ledger',
  'kalakar_payment',
  'kalakar_artisan',
];

export function formOf(database: string): OutboxForm {
  return EARLY_FORM_DATABASES.includes(database) ? 'early' : 'standard';
}

export function parkedStatus(form: OutboxForm): 'parked' | 'failed' {
  return form === 'early' ? 'failed' : 'parked';
}
