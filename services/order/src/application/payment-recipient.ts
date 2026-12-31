import type { PaymentRecipient } from '@kalakar/contracts';
import { isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { OrderDeps } from './deps.js';

// No address or vault token. Recheck a failed attempt against Payment's
// recorded state, since a late capture can supersede the failure (0104).
export function paymentRecipient(deps: Pick<OrderDeps, 'pool' | 'payments'>): PaymentRecipient {
  return {
    async buyerFor(order, synthetic, fact) {
      if (!isDisplayId('order', order)) return null;
      const {
        rows: [row],
      } = await deps.pool.query<{
        buyer_principal_id: Id<'user'>;
        payment_intent_id: Id<'pay'> | null;
        payable_minor: string;
      }>(
        `SELECT buyer_principal_id,payment_intent_id,payable_minor::text
         FROM app.customer_order WHERE order_ref=$1 AND is_synthetic=$2`,
        [order, synthetic],
      );
      if (!row) return null;
      if (fact.kind === 'invoice') {
        if (fact.grossMinor !== row.payable_minor) return null;
      } else {
        if (!row.payment_intent_id || toDisplayId('pay', row.payment_intent_id) !== fact.intent)
          return null;
        const saved = await deps.payments().view(fact.intent);
        if (
          saved?.intent !== fact.intent ||
          saved.order !== order ||
          saved.isSynthetic !== synthetic ||
          saved.amountMinor.toString() !== row.payable_minor
        )
          return null;
        if (fact.kind === 'failure') {
          if (saved.state !== 'failed' || saved.capturedMinor !== 0n) return null;
        } else if (
          (saved.state !== 'refunded' && saved.state !== 'partly_refunded') ||
          !/^[1-9][0-9]*$/.test(fact.refundedMinor) ||
          saved.refundedMinor < BigInt(fact.refundedMinor)
        )
          return null;
      }
      return toDisplayId('user', row.buyer_principal_id);
    },
  };
}
