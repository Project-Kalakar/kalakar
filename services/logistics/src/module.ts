import {
  ACCESS,
  CLUSTER_RHYTHM,
  LOGISTICS_DESK,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { calendar } from './application/calendar.js';
import { DATABASE, FORM } from './application/deps.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';

/** SVC-11, Batch and Logistics (DM-08). Built so far: the cluster calendar (task 2.01). */
export const LOGISTICS: KalakarModule = {
  folder: 'services/logistics',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const { extend, ...desk } = calendar({
      pool,
      access: () => contracts.resolve(ACCESS),
      clusters: () => contracts.resolve(CLUSTER_RHYTHM),
      production: environment(env) === 'production',
    });
    provide(LOGISTICS_DESK, desk);
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'logistics', pool, form: FORM })],
      // DM-08 §15 item 4: the rolling calendar, topped up once a night.
      jobs: [
        { name: 'logistics-calendar', every: { kind: 'daily', hour: 2, minute: 30 }, run: extend },
      ],
      health: [
        {
          name: 'logistics',
          check: async () => {
            await pool.query('SELECT 1 FROM app.courier LIMIT 1');
          },
        },
      ],
      async stop() {
        await pool.end();
      },
    });
  },
};
