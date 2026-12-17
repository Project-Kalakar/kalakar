import type { Pool, Tx } from '@kalakar/db';
import {
  ConsignmentStatusChanged,
  ItemDispatched,
  ItemPacked,
  QCPassed,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { FORM } from '../application/deps.js';
import {
  deliver,
  endShipment,
  moveShipment,
  shipmentByRef,
  shipmentOfPiece,
  type ShipmentRow,
} from '../application/shipments.js';
import { timeline } from '../application/timeline.js';
import { RECORDER } from './reservations.js';

const contextOf = (envelope: Envelope) => ({
  actor: RECORDER,
  correlationId: envelope.correlation_id,
});

async function told(
  tx: Tx,
  shipment: ShipmentRow,
  envelope: Envelope,
  kind: string,
  at: Date,
  from: 'hub' | 'courier_scan',
): Promise<void> {
  await timeline(tx, {
    order: shipment.order_id,
    kind,
    confidence: 'confirmed',
    at,
    expectedOn: null,
    source: envelope.event_id,
    from,
    shipment: shipment.shipment_id,
  });
}

/**
 * `order.hub` (DM-12 §07, §10): the hub's facts about a sold piece, on its shipment and on the
 * buyer's timeline. A piece in no paid order is not this consumer's; a late fact moves nothing back.
 */
export function hubFacts(pool: Pool): Consumer {
  return consumer({
    group: 'order.hub',
    topic: ItemPacked.topic,
    eventTypes: [QCPassed.eventType, ItemPacked.eventType, ItemDispatched.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (!isDisplayId('piece', envelope.aggregate_id)) return;
      const shipment = await shipmentOfPiece(
        tx,
        fromDisplayId('piece', envelope.aggregate_id),
        true,
      );
      if (shipment === undefined) return;
      if (envelope.event_type === QCPassed.eventType) {
        await told(
          tx,
          shipment,
          envelope,
          'quality_checked',
          new Date(envelope.occurred_at),
          'hub',
        );
        return;
      }
      if (envelope.event_type === ItemPacked.eventType) {
        const packed = ItemPacked.read(envelope);
        await told(tx, shipment, envelope, 'packed', new Date(packed.packed_at), 'hub');
        return;
      }
      const sent = ItemDispatched.read(envelope);
      const at = new Date(sent.dispatched_at);
      await moveShipment(tx, shipment, 'dispatched', at, sent.awb);
      await told(tx, shipment, envelope, 'handed_to_courier', at, 'hub');
    },
  });
}

/**
 * `order.shipment` (DM-12 §07): the courier's scans of a consumer's parcel, keyed by its shipment.
 * Delivery cites the scan's event and is told once; a parcel lost or sent back ends its shipment.
 */
export function consignmentFacts(pool: Pool): Consumer {
  return consumer({
    group: 'order.shipment',
    topic: ConsignmentStatusChanged.topic,
    eventTypes: [ConsignmentStatusChanged.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (!isDisplayId('shipment', envelope.aggregate_id)) return;
      const shipment = await shipmentByRef(tx, envelope.aggregate_id, true);
      if (shipment === undefined) return;
      const scan = ConsignmentStatusChanged.read(envelope);
      const at = new Date(scan.occurred_at);
      switch (scan.status) {
        case 'label_generated':
          return;
        case 'handed_over':
          await moveShipment(tx, shipment, 'dispatched', at, scan.awb);
          await told(tx, shipment, envelope, 'handed_to_courier', at, 'courier_scan');
          return;
        case 'in_transit':
          await moveShipment(tx, shipment, 'in_transit', at, scan.awb);
          await told(tx, shipment, envelope, 'in_transit', at, 'courier_scan');
          return;
        case 'delivered':
          await deliver(tx, shipment, envelope.event_id, at, contextOf(envelope));
          return;
        case 'lost':
          await endShipment(tx, shipment, 'lost', scan.reason_code ?? 'SHIP.LOST', at);
          return;
        case 'returned':
          await endShipment(
            tx,
            shipment,
            'returned_to_origin',
            scan.reason_code ?? 'SHIP.RETURNED',
            at,
          );
          return;
        case 'cancelled':
          await endShipment(tx, shipment, 'cancelled', scan.reason_code ?? 'SHIP.CANCELLED', at);
          return;
      }
    },
  });
}
