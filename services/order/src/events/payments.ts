import type { Pool, Tx } from '@kalakar/db';
import {
  PaymentCaptured,
  RefundCompleted,
  ReservationConfirmed,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, isDisplayId, newUuidV7 } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { paidIfReady } from '../application/payments.js';
import { timeline } from '../application/checkout.js';
import { FORM } from '../application/deps.js';
import { RECORDER } from './reservations.js';

const contextOf = (envelope: Envelope) => ({
  actor: RECORDER,
  correlationId: envelope.correlation_id,
});

/**
 * `order.payment` (DM-12 §10): the capture recorded on the order, which then is paid if every object
 * is confirmed; a refund's landing on the timeline. A capture for an order already cancelled is
 * ENG-01's to refund, never this consumer's to revive (decision 0097).
 */
export function paymentFacts(pool: Pool): Consumer {
  return consumer({
    group: 'order.payment',
    topic: PaymentCaptured.topic,
    eventTypes: [PaymentCaptured.eventType, RefundCompleted.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (!isDisplayId('pay', envelope.aggregate_id)) return;
      if (envelope.event_type === RefundCompleted.eventType) {
        const refund = RefundCompleted.read(envelope);
        const orderId = fromDisplayId('order', refund.order_ref);
        const { rowCount } = await tx.query(
          'SELECT 1 FROM app.customer_order WHERE order_id = $1',
          [orderId],
        );
        if (rowCount !== 1) return;
        await timeline(tx, {
          order: orderId,
          kind: 'refunded',
          confidence: 'confirmed',
          at: new Date(refund.completed_at),
          expectedOn: null,
          source: envelope.event_id,
        });
        return;
      }
      const captured = PaymentCaptured.read(envelope);
      const orderId = fromDisplayId('order', captured.order_ref);
      const intentId = fromDisplayId('pay', envelope.aggregate_id);
      const { rowCount } = await tx.query(
        `UPDATE app.customer_order
            SET capture_event_id = $3, payment_intent_id = COALESCE(payment_intent_id, $2)
          WHERE order_id = $1 AND state = 'placed' AND capture_event_id IS NULL
            AND (payment_intent_id IS NULL OR payment_intent_id = $2)`,
        [orderId, intentId, envelope.event_id],
      );
      if (rowCount !== 1) return;
      await paidIfReady(tx, orderId, new Date(envelope.occurred_at), contextOf(envelope));
    },
  });
}

async function confirm(tx: Tx, envelope: Envelope): Promise<void> {
  const event = ReservationConfirmed.read(envelope);
  if (event.order_ref === null) return;
  const orderId = fromDisplayId('order', event.order_ref);
  const reservationId = fromDisplayId('resv', envelope.aggregate_id);
  const at = new Date(envelope.occurred_at);
  const { rows: orders } = await tx.query<{ state: string }>(
    'SELECT state FROM app.customer_order WHERE order_id = $1 FOR UPDATE',
    [orderId],
  );
  if (orders[0]?.state !== 'placed') return;
  for (const { piece_ref: piece } of event.pieces) {
    const pieceId = fromDisplayId('piece', piece);
    if (event.rebind_of_ref === null) {
      await tx.query(
        `UPDATE app.allocation SET state = 'confirmed', confirmation_event_id = $3, confirmed_at = $4
          WHERE order_id = $5 AND reservation_id = $1 AND piece_id = $2
            AND state = 'awaiting_confirmation'`,
        [reservationId, pieceId, envelope.event_id, at, orderId],
      );
      continue;
    }
    // F-16 (DM-11 §09): the same piece under a new reservation. The original object is replaced by
    // a row naming it, so the order says which reservation bound the piece at each moment.
    const originalId = fromDisplayId('resv', event.rebind_of_ref);
    const { rows: originals } = await tx.query<{
      allocation_id: string;
      order_line_id: string;
      state: string;
    }>(
      `SELECT allocation_id, order_line_id, state FROM app.allocation
        WHERE order_id = $1 AND reservation_id = $2 AND piece_id = $3 FOR UPDATE`,
      [orderId, originalId, pieceId],
    );
    const [original] = originals;
    if (original === undefined) continue;
    const { rowCount: already } = await tx.query(
      'SELECT 1 FROM app.allocation WHERE reservation_id = $1 AND piece_id = $2',
      [reservationId, pieceId],
    );
    if (already === 1) continue;
    if (original.state === 'awaiting_confirmation') {
      await tx.query(
        `UPDATE app.allocation SET state = 'superseded', closed_at = $2,
                close_reason_code = 'ALLOC.REBOUND'
          WHERE allocation_id = $1`,
        [original.allocation_id, at],
      );
    }
    await tx.query(
      `INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id, reservation_id,
         state, confirmation_event_id, confirmed_at, replaces_allocation_id, replaced_piece_id,
         replacement_kind)
       VALUES ($1, $2, $3, $4, $5, 'confirmed', $6, $7, $8, $4, 'rebind')`,
      [
        newUuidV7(at),
        original.order_line_id,
        orderId,
        pieceId,
        reservationId,
        envelope.event_id,
        at,
        original.allocation_id,
      ],
    );
    // It is the buyer's after all: out of the bag it was put back in when the payment failed.
    await tx.query(
      `DELETE FROM app.cart_line WHERE piece_id = $1 AND cart_id IN (
         SELECT c.cart_id FROM app.cart c JOIN app.customer_order o
             ON o.buyer_principal_id = c.owner_principal_id
          WHERE o.order_id = $2 AND c.status = 'active')`,
      [pieceId, orderId],
    );
  }
  await paidIfReady(tx, orderId, at, contextOf(envelope));
}

/**
 * `order.reservation_confirmed` (DM-12 §05, §10): each object confirmed by the reservation that
 * binds it, a re-bound one by a replacement row; then paid, if the capture is already here.
 */
export function confirmations(pool: Pool): Consumer {
  return consumer({
    group: 'order.reservation_confirmed',
    topic: ReservationConfirmed.topic,
    eventTypes: [ReservationConfirmed.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (!isDisplayId('resv', envelope.aggregate_id)) return;
      await confirm(tx, envelope);
    },
  });
}
