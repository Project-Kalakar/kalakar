import {
  ACCESS,
  CLUSTER_RHYTHM,
  LOGISTICS_DESK,
  PIECE_TRAVEL,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { batches } from './application/batches.js';
import { calendar } from './application/calendar.js';
import { DATABASE, FORM } from './application/deps.js';
import { reconciliation } from './application/reconciliation.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { stoppedPieces } from './events/pieces.js';

/** SVC-11, Batch and Logistics (DM-08). Built so far: the cluster calendar, and batches from the village
 * to the hub's door and their reconciliation (tasks 2.01, 2.02). */
export const LOGISTICS: KalakarModule = {
  folder: 'services/logistics',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps = {
      pool,
      access: () => contracts.resolve(ACCESS),
      clusters: () => contracts.resolve(CLUSTER_RHYTHM),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      production: environment(env) === 'production',
    };
    const { extend, ...planned } = calendar(deps);
    provide(LOGISTICS_DESK, { ...planned, ...batches(deps), ...reconciliation(deps) });
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'logistics', pool, form: FORM })],
      consumers: [stoppedPieces(pool)],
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
