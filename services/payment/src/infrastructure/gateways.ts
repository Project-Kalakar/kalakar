import { buyerSiteOrigin, environment } from '@kalakar/contracts';
import type { PaymentGateway } from '../domain/gateway.js';
import { standInGateway, type StandInGateway } from './stand-in.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Which gateway this deployment pays through (decision 0097). Razorpay's adapter is written when
 * its account exists (decision 0094: at the end), so a deployment given its keys refuses to start
 * rather than pretend. Development and tests use the stand-in; production without Razorpay has
 * none, and every payment is refused by name.
 */
export function gatewayFromEnv(env: Env): PaymentGateway | null {
  const razorpay = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'].some(
    (name) => (env[name]?.trim() ?? '') !== '',
  );
  if (razorpay) {
    throw new Error(
      'Razorpay keys are set, but its adapter is built when the account exists (decision 0097)',
    );
  }
  if (environment(env) === 'production') return null;
  return standInGateway({ siteOrigin: buyerSiteOrigin(env) });
}

export function isStandIn(gateway: PaymentGateway | null): gateway is StandInGateway {
  return gateway?.name === 'stand_in';
}
