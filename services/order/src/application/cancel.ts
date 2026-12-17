import type { OrderCancelReason } from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import { OrderCancelled } from '@kalakar/events';
import { writeOutbox } from '@kalakar/outbox';
import { FORM, TOPIC } from './deps.js';
import { timeline } from './timeline.js';

/**
 * An order cancelled (DM-12 §04): its live objects let go, the buyer told on the timeline, and
 * `OrderCancelled` with its reason and whether money is owed back. The order's row is the caller's
 * to have locked; one already cancelled is left as it is.
 */
export async function cancelled(
  tx: Tx,
  order: { readonly order_id: string; readonly order_ref: string; readonly is_synthetic: boolean },
  input: {
    readonly reason: OrderCancelReason;
    readonly refundOwed: boolean;
    readonly actor: string;
    readonly correlationId: string;
  },
  at: Date,
): Promise<void> {
  await tx.query(
    `UPDATE app.allocation SET state = 'released', closed_at = $2,
            close_reason_code = 'ALLOC.ORDER_CANCELLED'
      WHERE order_id = $1 AND state IN ('awaiting_confirmation', 'confirmed')`,
    [order.order_id, at],
  );
  await tx.query(
    `UPDATE app.customer_order SET state = 'cancelled', cancelled_at = $2, cancel_reason_code = $3
      WHERE order_id = $1`,
    [order.order_id, at, input.reason],
  );
  await timeline(tx, {
    order: order.order_id,
    kind: 'cancelled',
    confidence: 'confirmed',
    at,
    expectedOn: null,
    source: order.order_id,
  });
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    OrderCancelled.create({
      aggregateId: order.order_ref,
      context: {
        actor: input.actor,
        correlationId: input.correlationId,
        isSynthetic: order.is_synthetic,
      },
      occurredAt: at,
      payload: {
        reason_code: input.reason,
        refund_owed: input.refundOwed,
        coupon_redemption_id: null,
      },
    }),
  );
}
