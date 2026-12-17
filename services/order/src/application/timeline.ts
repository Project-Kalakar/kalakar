import type { Tx } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';

/**
 * What the customer is told (DM-12 §08), keyed by what caused it: `source` is that event's ID, so a
 * fact told twice is written once. From the platform unless it came from the hub, a courier's scan
 * or the village leg, which is never more than reported.
 */
export async function timeline(
  tx: Tx,
  entry: {
    readonly order: string;
    readonly kind: string;
    readonly confidence: 'confirmed' | 'reported' | 'expected';
    readonly at: Date;
    readonly expectedOn: string | null;
    readonly source: string;
    readonly from?: 'platform' | 'hub' | 'village_batch' | 'courier_scan' | 'ops_manual';
    readonly shipment?: string | null;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.timeline_entry (timeline_entry_id, order_id, shipment_id, entry_kind, source,
       timeline_source_confidence, location_granularity, occurred_at, expected_on,
       source_event_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'none', $7, $8, $9)
     ON CONFLICT (source_event_id, entry_kind) DO NOTHING`,
    [
      newUuidV7(entry.at),
      entry.order,
      entry.shipment ?? null,
      entry.kind,
      entry.from ?? 'platform',
      entry.confidence,
      entry.at,
      entry.expectedOn,
      entry.source,
    ],
  );
}
