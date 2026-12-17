import type { Bff, PaymentIntentsContract } from '@kalakar/contracts';
import { newId, toDisplayId } from '@kalakar/ids';
import { isStandIn } from '../infrastructure/gateways.js';
import type { PaymentDeps } from './deps.js';
import { paymentIntents } from './gateway-contract.js';
import { WEBHOOK_PATH, paymentWebhook } from './webhook.js';

/**
 * The intents and the webhook over one gateway. The stand-in calls the same door Razorpay would,
 * with the bytes it signed, so everything after the signature is what production runs.
 */
export function paymentGateway(deps: PaymentDeps): {
  readonly intents: PaymentIntentsContract;
  readonly webhook: Bff;
} {
  const webhook = paymentWebhook(deps);
  const gateway = deps.gateway;
  if (isStandIn(gateway)) {
    gateway.connect(async (raw) => {
      const answer = await webhook.handle({
        method: 'POST',
        path: WEBHOOK_PATH,
        query: {},
        body: undefined,
        caller: null,
        raw,
        correlationId: toDisplayId('req', newId('req')),
      });
      return answer.status;
    });
  }
  return { intents: paymentIntents(deps), webhook };
}
