import {
  ACCESS,
  PAYMENT_DESK,
  PAYMENT_FAILURES,
  PAYMENT_INTENTS,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM, type PaymentDeps } from './application/deps.js';
import { paymentFailures } from './application/failures.js';
import { invoices } from './application/invoices.js';
import { reconcileDay, yesterdayInIndia } from './application/settlements.js';
import { paymentGateway } from './application/wiring.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { gatewayFromEnv, isStandIn } from './infrastructure/gateways.js';
import { seedCounters } from './infrastructure/seed.js';

/**
 * SVC-10, Payment (DM-04): the invoice register (stage 2), and since stage 3 the intents, the
 * gateway's webhook, refunds and settlements (decision 0097), against Razorpay's stand-in until
 * Razorpay is connected.
 */
export const PAYMENT: KalakarModule = {
  folder: 'services/payment',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedCounters(env),
  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const gateway = gatewayFromEnv(env);
    const deps: PaymentDeps = {
      pool,
      access: () => contracts.resolve(ACCESS),
      production: environment(env) === 'production',
      gateway,
      alarm: alarm ?? (() => undefined),
    };
    const { intents, webhook } = paymentGateway(deps);
    provide(PAYMENT_FAILURES, { read: paymentFailures(deps) });
    provide(PAYMENT_DESK, invoices(deps));
    provide(PAYMENT_INTENTS, intents);
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'payment', pool, form: FORM })],
      bffs: [webhook],
      jobs: [
        // Plan §B9: yesterday's settlements, each recorded once however often this runs.
        {
          name: 'payment.settlements',
          every: { kind: 'daily', hour: 6, minute: 0 },
          run: async () => {
            if (gateway !== null) await reconcileDay(deps, yesterdayInIndia(new Date()));
          },
        },
        ...(isStandIn(gateway)
          ? [
              {
                name: 'payment.stand_in_webhooks',
                every: { kind: 'interval' as const, ms: 2_000 },
                run: () => gateway.flush(),
              },
            ]
          : []),
      ],
      health: [
        {
          name: 'payment',
          check: async () => {
            await pool.query('SELECT 1 FROM app.series_counter LIMIT 1');
          },
        },
        ...(gateway === null
          ? [{ name: 'payment.gateway', check: () => Promise.resolve(), off: true as const }]
          : []),
      ],
      stop: () => pool.end(),
    });
  },
};
