import { createHash } from 'node:crypto';
import type { ConsignmentView, LogisticsContract, OrderCommandsContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { ItemDispatched, ItemPacked, type Envelope } from '@kalakar/events';
import { newId, toDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { systemAuthority, type Authority } from '@kalakar/permissions';
import { STAND_IN_COURIER } from '../infrastructure/serviceability-stand-in.js';
import { FORM } from './deps.js';
import type { carrierScans } from './tracking.js';

/**
 * The stand-in courier's own words for what happened to a parcel, mapped by Logistics' seed into
 * DM-08's vocabulary like any carrier's (decision 0099). Development and tests only.
 */
export const STAND_IN_SCANS = {
  pickedUp: 'Picked up',
  inTransit: 'In transit',
  outForDelivery: 'Out for delivery',
  delivered: 'Delivered',
} as const;

/**
 * Synthetic, labelled, stand-in only (plan §B14): what a stand-in label quotes for carriage. Real
 * figures come with the aggregator's rate cards (task 2.06).
 */
export const STAND_IN_SYNTHETIC_FREIGHT_MINOR = '5000';

/** The courier's tracking number for a parcel: the same however often its packing is told. */
export function standInAwb(seed: string): string {
  const digits = BigInt(`0x${createHash('sha256').update(seed).digest('hex').slice(0, 15)}`)
    .toString()
    .padStart(12, '0')
    .slice(-12);
  return `SI${digits}`;
}

export interface StandInCourierDeps {
  readonly pool: Pool;
  readonly orders: () => Pick<OrderCommandsContract, 'parcelOf'>;
  readonly labelAs: (
    authority: Authority,
    input: Parameters<LogisticsContract['recordLabel']>[1],
  ) => Promise<ConsignmentView>;
  readonly scans: ReturnType<typeof carrierScans>;
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  readonly now?: () => Date;
}

/** The stand-in is a courier: it acts as the courier feed does (decision 0099). */
const ACTOR = 'system:logistics.courier_feed';

/**
 * Development's stand-in for the shipping aggregator and its courier (decision 0099), refused in
 * production as the stand-in pincode master is: a sold piece packed at the hub is booked a label
 * from the packing's own size and weight, picked up when the hub hands it over, and carried a step
 * at a time by `advance`, each step a scan told through the same recorder a real courier's webhook
 * uses.
 */
export function standInCourier(deps: StandInCourierDeps): {
  readonly parcels: Consumer;
  readonly advance: () => Promise<void>;
} {
  const now = deps.now ?? (() => new Date());

  const booked = async (envelope: Envelope): Promise<void> => {
    const packed = ItemPacked.read(envelope);
    const parcel = await deps.orders().parcelOf(packed.piece_ref);
    // A piece no paid order waits for is no consumer's parcel.
    if (parcel === null) return;
    const authority = systemAuthority(ACTOR, 'batch.track', {
      correlationId: envelope.correlation_id,
      causedBy: { event_id: envelope.event_id },
      isSynthetic: parcel.isSynthetic,
    });
    try {
      // The packing's event ID is the parcel's ID, so telling it again books nothing more.
      await deps.labelAs(authority, {
        consignment: envelope.event_id,
        owner: { kind: 'shipment', shipment: parcel.shipment },
        courier: STAND_IN_COURIER.code,
        awb: standInAwb(envelope.event_id),
        destinationPincode: parcel.pincode,
        checked: 'local_master',
        dimensionsMm: {
          length: packed.length_mm,
          width: packed.width_mm,
          height: packed.height_mm,
        },
        weightG: packed.gross_weight_g,
        freightMinor: STAND_IN_SYNTHETIC_FREIGHT_MINOR,
      });
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : 'unexpected';
      // A pincode the stand-in does not serve, or a parcel the shipment already has, is a person's.
      deps.alarm('logistics.stand_in_not_booked', { piece: packed.piece_ref, error: code });
    }
  };

  const pickedUp = async (envelope: Envelope): Promise<void> => {
    const sent = ItemDispatched.read(envelope);
    const parcel = await deps.orders().parcelOf(sent.piece_ref);
    if (parcel === null) return;
    const { rows } = await deps.pool.query<{ awb: string }>(
      `SELECT c.awb FROM app.consignment c JOIN app.courier k USING (courier_id)
        WHERE k.courier_code = $1 AND c.shipment_ref = $2 AND c.status = 'label_generated'`,
      [STAND_IN_COURIER.code, parcel.shipment],
    );
    const awb = rows[0]?.awb;
    if (awb === undefined) return;
    await deps.scans.record(
      [
        {
          courier: STAND_IN_COURIER.code,
          awb,
          status: STAND_IN_SCANS.pickedUp,
          occurredAt: new Date(sent.dispatched_at),
          eventId: `stand-in:${envelope.event_id}`,
          place: null,
        },
      ],
      { correlationId: envelope.correlation_id, isSynthetic: envelope.is_synthetic },
    );
  };

  const parcels = consumer({
    group: 'logistics.stand_in_parcels',
    topic: ItemPacked.topic,
    eventTypes: [ItemPacked.eventType, ItemDispatched.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: () => Promise.resolve(),
  });

  return {
    parcels: {
      ...parcels,
      async handle(envelope) {
        if (envelope.event_type === ItemPacked.eventType) await booked(envelope);
        else await pickedUp(envelope);
        return parcels.handle(envelope);
      },
    },

    /** Every stand-in parcel still moving goes one step on: in transit, out for delivery, delivered. */
    async advance() {
      const at = now();
      const { rows } = await deps.pool.query<{ awb: string; last: string | null }>(
        `SELECT c.awb,
                (SELECT t.carrier_status_raw FROM app.tracking_event t
                  WHERE t.consignment_id = c.consignment_id AND t.source = 'carrier_feed'
                  ORDER BY t.occurred_at DESC, t.recorded_at DESC LIMIT 1) AS last
           FROM app.consignment c JOIN app.courier k USING (courier_id)
          WHERE k.courier_code = $1 AND c.status IN ('handed_over', 'in_transit')
          ORDER BY c.label_generated_at LIMIT 200`,
        [STAND_IN_COURIER.code],
      );
      const next: Readonly<Record<string, string>> = {
        [STAND_IN_SCANS.pickedUp]: STAND_IN_SCANS.inTransit,
        [STAND_IN_SCANS.inTransit]: STAND_IN_SCANS.outForDelivery,
        [STAND_IN_SCANS.outForDelivery]: STAND_IN_SCANS.delivered,
      };
      for (const row of rows) {
        const status = next[row.last ?? STAND_IN_SCANS.pickedUp];
        if (status === undefined) continue;
        await deps.scans.record(
          [
            {
              courier: STAND_IN_COURIER.code,
              awb: row.awb,
              status,
              occurredAt: at,
              eventId: `stand-in:${row.awb}:${status}`,
              place: status === STAND_IN_SCANS.inTransit ? 'Stand-in sorting centre' : null,
            },
          ],
          // The stand-in exists only outside production: everything it carries is a test account's.
          { correlationId: toDisplayId('req', newId('req', at)), isSynthetic: true },
        );
      }
    },
  };
}
