import type { Pool, Tx } from '@kalakar/db';
import {
  OrderCancelled,
  ReservationExpired,
  ReservationReleased,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { timeline } from '../application/checkout.js';
import { FORM, TOPIC } from '../application/deps.js';

/** Order's own principal, which records what SVC-08 decided (decision 0093). */
export const RECORDER = 'system:order.recorder';

/**
 * `order.reservations` (DM-12 §05, DM-11 §09): a placed order whose hold ended before payment began
 * cannot be paid for what it was sold. Its allocation is released, the order cancelled
 * (`ORDER.PAYMENT_FAILED`, nothing to refund: no money was taken), and the buyer told. A release
 * from a payment in flight or from a confirmed sale is ENG-01's to act on (decision 0097), and an
 * order already paid, or a hold no order binds, is not this consumer's.
 */
export function reservationEnds(pool: Pool): Consumer {
  return consumer({
    group: 'order.reservations',
    topic: ReservationExpired.topic,
    eventTypes: [ReservationExpired.eventType, ReservationReleased.eventType],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: (tx, envelope) => ended(tx, envelope),
  });
}

async function ended(tx: Tx, envelope: Envelope): Promise<void> {
  if (!isDisplayId('resv', envelope.aggregate_id)) return;
  if (
    envelope.event_type === ReservationReleased.eventType &&
    ReservationReleased.read(envelope).closed_from !== 'held'
  ) {
    return;
  }
  const reason =
    envelope.event_type === ReservationExpired.eventType
      ? 'ALLOC.HOLD_EXPIRED'
      : `ALLOC.${ReservationReleased.read(envelope).reason_code.slice('RESV.'.length)}`;
  const at = new Date(envelope.occurred_at);
  const { rows } = await tx.query<{ allocation_id: string; order_id: string; order_ref: string }>(
    `SELECT a.allocation_id, a.order_id, o.order_ref
       FROM app.allocation a JOIN app.customer_order o USING (order_id)
      WHERE a.reservation_id = $1 AND a.state = 'awaiting_confirmation' AND o.state = 'placed'
      FOR UPDATE OF a, o`,
    [fromDisplayId('resv', envelope.aggregate_id)],
  );
  for (const row of rows) {
    await tx.query(
      `UPDATE app.allocation SET state = 'released', closed_at = $2, close_reason_code = $3
        WHERE allocation_id = $1`,
      [row.allocation_id, at, reason],
    );
    // The order's other objects go with it: an order is paid whole or not at all.
    await tx.query(
      `UPDATE app.allocation
          SET state = 'released', closed_at = $2, close_reason_code = 'ALLOC.ORDER_CANCELLED'
        WHERE order_id = $1 AND state = 'awaiting_confirmation'`,
      [row.order_id, at],
    );
    await tx.query(
      `UPDATE app.customer_order
          SET state = 'cancelled', cancelled_at = $2, cancel_reason_code = 'ORDER.PAYMENT_FAILED'
        WHERE order_id = $1 AND state = 'placed'`,
      [row.order_id, at],
    );
    await timeline(tx, {
      order: row.order_id,
      kind: 'cancelled',
      confidence: 'confirmed',
      at,
      expectedOn: null,
      source: envelope.event_id,
    });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      OrderCancelled.create({
        aggregateId: row.order_ref,
        context: {
          actor: RECORDER,
          correlationId: envelope.correlation_id,
          isSynthetic: envelope.is_synthetic,
        },
        occurredAt: at,
        payload: {
          reason_code: 'ORDER.PAYMENT_FAILED',
          refund_owed: false,
          coupon_redemption_id: null,
        },
      }),
    );
  }
}
