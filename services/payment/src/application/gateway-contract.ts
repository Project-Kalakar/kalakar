import type { PaymentIntentsContract } from '@kalakar/contracts';
import { isStandIn } from '../infrastructure/gateways.js';
import type { PaymentDeps } from './deps.js';
import { abandonIntent, intentByRef, openIntent, statusOf, viewOf } from './intents.js';
import { refund, refundsOf } from './refunds.js';

/** SVC-10's intents and refunds, for Order, ENG-01 and the buyer BFF (decision 0097). */
export function paymentIntents(deps: PaymentDeps): PaymentIntentsContract {
  const gateway = deps.gateway;
  return {
    open: (input) => openIntent(deps, input),
    async view(intent) {
      const row = await intentByRef(deps.pool, intent);
      return row === undefined ? null : viewOf(row);
    },
    async forOrder(order) {
      const { rows } = await deps.pool.query<{ display_id: string }>(
        'SELECT display_id FROM app.payment_intent WHERE idempotency_key = $1',
        [order],
      );
      const found =
        rows[0] === undefined ? undefined : await intentByRef(deps.pool, rows[0].display_id);
      return found === undefined ? null : viewOf(found);
    },
    abandon: (input) => abandonIntent(deps, input),
    status: (intent) => statusOf(deps, intent),
    refund: (input) => refund(deps, input),
    refunds: (intent) => refundsOf(deps, intent),
    standIn: isStandIn(gateway)
      ? {
          attempt: (orderRef) => gateway.attempt(orderRef),
          finish: (o, outcome) => gateway.finish(o, outcome),
          later: (o, answer) =>
            answer === 'captured_after_failure'
              ? gateway.captureAfterFailure(o)
              : gateway.settlePending(o, answer),
        }
      : null,
  };
}
