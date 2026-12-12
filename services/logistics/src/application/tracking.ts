import { writeAudit } from '@kalakar/audit';
import type { ConsignmentStatus, TrackingLine } from '@kalakar/contracts';
import { constraintOf, transaction, type Pool, type Tx } from '@kalakar/db';
import { ConsignmentStatusChanged, rfc3339 } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { FORM, SERVICE } from './deps.js';

/** One scan as a carrier reported it, already proved to be theirs (courier-feed.ts). */
export interface CarrierScan {
  readonly courier: string;
  readonly awb: string;
  /** The carrier's own words. */
  readonly status: string;
  readonly occurredAt: Date;
  /** The carrier's own ID for this event: what a repeat is recognised by. */
  readonly eventId: string;
  readonly place: string | null;
}

/**
 * What became of a scan. `unknown_status`: no row of the map holds the carrier's words, so nothing
 * is guessed and the parcel's last known status stands (DM-08 §11).
 */
export type ScanOutcome = 'recorded' | 'duplicate' | 'unknown_parcel' | 'unknown_status';

type Normalised =
  | 'label_generated'
  | 'picked_up'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'delivery_attempted'
  | 'returned'
  | 'lost';

/**
 * How far along a normalised status puts the parcel. `returned` and `lost` move nothing here: they
 * end a parcel, and an end needs a `SHIP.` reason a person confirms (decision 0074).
 */
const REACHES: Readonly<Partial<Record<Normalised, ConsignmentStatus>>> = {
  picked_up: 'handed_over',
  in_transit: 'in_transit',
  out_for_delivery: 'in_transit',
  delivery_attempted: 'in_transit',
  delivered: 'delivered',
};
/** The order a parcel moves in. It never moves back, and never out of an end. */
const ALONG: readonly ConsignmentStatus[] = [
  'label_generated',
  'handed_over',
  'in_transit',
  'delivered',
];

export interface ConsignmentRow {
  consignment_id: string;
  shipment_ref: string | null;
  corporate_delivery_id: string | null;
  corporate_order_ref: string | null;
  courier_code: string;
  awb: string;
  status: ConsignmentStatus;
}

interface TimelineRow {
  occurred_at: Date;
  recorded_at: Date;
  source: TrackingLine['source'];
  normalised_status: string;
  location_label: string | null;
  carrier_status_raw: string | null;
  is_out_of_order: boolean;
}

/** A parcel's or a batch's timeline, newest first, as each source told it. */
export async function timeline(
  db: Pick<Tx, 'query'>,
  of: { readonly consignment: string } | { readonly batch: string },
): Promise<readonly TrackingLine[]> {
  const [column, id] =
    'consignment' in of ? ['consignment_id', of.consignment] : ['batch_id', of.batch];
  const { rows } = await db.query<TimelineRow>(
    `SELECT occurred_at, recorded_at, source, normalised_status, location_label,
            carrier_status_raw, is_out_of_order
       FROM app.tracking_event WHERE ${column} = $1
      ORDER BY occurred_at DESC, recorded_at DESC LIMIT 500`,
    [id],
  );
  return rows.map((row) => ({
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    source: row.source,
    status: row.normalised_status,
    place: row.location_label,
    carrierStatus: row.carrier_status_raw,
    outOfOrder: row.is_out_of_order,
  }));
}

/**
 * The village leg (F-02): no one scans a parcel on a bus, so all that is ever said is that it left
 * its cluster, and later that it reached the hub. Nothing in between, and never a place on a map.
 */
export async function villageLeg(
  tx: Tx,
  input: {
    readonly batchId: string;
    readonly status: 'left_cluster' | 'arrived_at_hub';
    /** The cluster's name, for its departure only. */
    readonly cluster: string | null;
    readonly occurredAt: Date;
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO app.tracking_event (tracking_event_id, batch_id, source, normalised_status,
       location_granularity, location_label, occurred_at, observation_confidence)
     VALUES ($1, $2, 'platform_batch', $3, $4, $5, $6, $7)`,
    [
      newUuidV7(),
      input.batchId,
      input.status,
      input.cluster === null ? 'none' : 'cluster_departure',
      input.cluster,
      input.occurredAt,
      input.status === 'left_cluster' ? 'reported' : 'confirmed',
    ],
  );
}

/** Moves a parcel's status and says so to its owner, with who did it. */
export async function moveConsignment(
  tx: Tx,
  row: ConsignmentRow,
  authority: Authority,
  to: ConsignmentStatus,
  how: { readonly occurredAt: Date; readonly reasonCode: string | null },
): Promise<void> {
  const owner = row.shipment_ref ?? row.corporate_order_ref;
  if (owner === null) throw new Error('a consignment without an owner');
  await tx.query(
    `UPDATE app.consignment SET status = $2, terminal_reason = $3,
            handed_over_at = COALESCE(handed_over_at, $4) WHERE consignment_id = $1`,
    [row.consignment_id, to, how.reasonCode, how.occurredAt],
  );
  await writeOutbox(
    tx,
    FORM,
    ConsignmentStatusChanged.topic,
    ConsignmentStatusChanged.create({
      aggregateId: owner,
      context: authority.context,
      occurredAt: how.occurredAt,
      payload: {
        consignment_ref: row.consignment_id,
        courier_code: row.courier_code,
        awb: row.awb,
        corporate_delivery_ref: row.corporate_delivery_id,
        from_status:
          row.status === 'returned' || row.status === 'lost' || row.status === 'cancelled'
            ? null
            : row.status,
        status: to,
        reason_code: how.reasonCode,
        occurred_at: rfc3339(how.occurredAt),
      },
    }),
  );
  await writeAudit(tx, FORM, {
    ...authority,
    serviceId: SERVICE,
    entityType: 'consignment',
    entityId: row.consignment_id,
    action: 'status_changed',
    change: {
      kind: 'update',
      before: { status: row.status, reason_code: null },
      after: { status: to, reason_code: how.reasonCode },
    },
  });
}

/**
 * Records carriers' scans (task 2.05, DM-08 §11): each once, however often it is sent, under one
 * vocabulary, with the place only as precise as the carrier's status allows. A scan that happened
 * before one already held is kept and marked, and moves nothing back.
 */
export function carrierScans(pool: Pool): {
  readonly record: (
    scans: readonly CarrierScan[],
    context: { readonly correlationId: string; readonly isSynthetic: boolean },
  ) => Promise<readonly ScanOutcome[]>;
} {
  const one = async (scan: CarrierScan, authority: Authority): Promise<ScanOutcome> => {
    try {
      return await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows } = await tx.query<ConsignmentRow & { courier_id: string }>(
          `SELECT c.consignment_id, c.shipment_ref, c.corporate_delivery_id, c.corporate_order_ref,
                  k.courier_code, c.awb, c.status, c.courier_id
             FROM app.consignment c JOIN app.courier k USING (courier_id)
            WHERE k.courier_code = $1 AND c.awb = $2 FOR UPDATE OF c`,
          [scan.courier, scan.awb],
        );
        const [parcel] = rows;
        if (parcel === undefined) return 'unknown_parcel';
        const { rows: meanings } = await tx.query<{ status: Normalised; granularity: string }>(
          `SELECT normalised_status AS status, implied_granularity AS granularity
             FROM app.tracking_status_map WHERE courier_id = $1 AND carrier_status_raw = $2`,
          [parcel.courier_id, scan.status],
        );
        const [meaning] = meanings;
        if (meaning === undefined) return 'unknown_status';
        // A place is said only when the carrier's own status can know one.
        const place =
          meaning.granularity === 'city' || meaning.granularity === 'facility' ? scan.place : null;
        await tx.query(
          `INSERT INTO app.tracking_event (tracking_event_id, consignment_id, source,
             carrier_status_raw, normalised_status, location_granularity, location_label,
             occurred_at, source_event_id, is_out_of_order)
           VALUES ($1, $2, 'carrier_feed', $3, $4, $5, $6, $7, $8,
             EXISTS (SELECT 1 FROM app.tracking_event
                      WHERE consignment_id = $2 AND occurred_at > $7))`,
          [
            newUuidV7(),
            parcel.consignment_id,
            scan.status,
            meaning.status,
            place === null ? 'none' : meaning.granularity,
            place,
            scan.occurredAt,
            scan.eventId,
          ],
        );
        const reached = REACHES[meaning.status];
        const here = ALONG.indexOf(parcel.status);
        if (reached !== undefined && here !== -1 && ALONG.indexOf(reached) > here) {
          await moveConsignment(tx, parcel, authority, reached, {
            occurredAt: scan.occurredAt,
            reasonCode: null,
          });
        }
        return 'recorded';
      });
    } catch (error) {
      // DM-08 rev. 1.2: one row per carrier event across every month, written by the log itself.
      if (constraintOf(error) === 'tracking_event_once_pk') return 'duplicate';
      throw error;
    }
  };

  return {
    async record(scans, context) {
      const authority = systemAuthority('system:logistics.courier_feed', 'batch.track', context);
      const outcomes: ScanOutcome[] = [];
      // One at a time, in the order they came: a parcel's scans are a sequence.
      for (const scan of scans) outcomes.push(await one(scan, authority));
      return outcomes;
    },
  };
}
