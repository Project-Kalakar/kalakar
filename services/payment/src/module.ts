import { ACCESS, PAYMENT_DESK, environment, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM } from './application/deps.js';
import { invoices } from './application/invoices.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { seedCounters } from './infrastructure/seed.js';

/** SVC-10, Payment (DM-04): the invoice register until the gateway is built (stage 3). */
export const PAYMENT: KalakarModule = {
  folder: 'services/payment',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedCounters(env),
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(
      PAYMENT_DESK,
      invoices({
        pool,
        access: () => contracts.resolve(ACCESS),
        production: environment(env) === 'production',
      }),
    );
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'payment', pool, form: FORM })],
      health: [
        {
          name: 'payment',
          check: async () => {
            await pool.query('SELECT 1 FROM app.series_counter LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
