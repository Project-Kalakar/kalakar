import type { Tx } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';

/** What the customer is told (DM-12 §08): from the platform, keyed by what caused it. */
export async function timeline(
  tx: Tx,
  entry: {
    readonly order: string;
    readonly kind: string;
    readonly confidence: 'confirmed' | 'expected';
    readonly at: Date;
    readonly expectedOn: string | null;
    readonly source: string;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.timeline_entry (timeline_entry_id, order_id, entry_kind, source,
       timeline_source_confidence, location_granularity, occurred_at, expected_on,
       source_event_id)
     VALUES ($1, $2, $3, 'platform', $4, 'none', $5, $6, $7)
     ON CONFLICT (source_event_id, entry_kind) DO NOTHING`,
    [
      newUuidV7(entry.at),
      entry.order,
      entry.kind,
      entry.confidence,
      entry.at,
      entry.expectedOn,
      entry.source,
    ],
  );
}
