import {
  ACCESS,
  CLUSTER_RHYTHM,
  LOGISTICS_DESK,
  MANIFEST,
  PIECE_TRAVEL,
  PROMISE_INPUTS,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { batches } from './application/batches.js';
import { calendar } from './application/calendar.js';
import { consignments } from './application/consignments.js';
import { courierWebhook } from './application/courier-webhook.js';
import { DATABASE, FORM } from './application/deps.js';
import { manifest } from './application/manifest.js';
import { promiseInputs } from './application/promise-inputs.js';
import { reconciliation } from './application/reconciliation.js';
import { carrierScans } from './application/tracking.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { stoppedPieces } from './events/pieces.js';
import { sampleFeed } from './infrastructure/courier-feed.js';

/** SVC-11, Batch and Logistics (DM-08). Built so far: the cluster calendar, and batches from the village
 * to the hub's door and their reconciliation, and parcels as their couriers tell of them (tasks
 * 2.01 to 2.05). */
export const LOGISTICS: KalakarModule = {
  folder: 'services/logistics',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps = {
      pool,
      access: () => contracts.resolve(ACCESS),
      clusters: () => contracts.resolve(CLUSTER_RHYTHM),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      production: environment(env) === 'production',
    };
    const secret = env['COURIER_SAMPLE_SECRET'] ?? '';
    if (secret !== '' && deps.production) {
      throw new Error('COURIER_SAMPLE_SECRET: the sample courier is for development only');
    }
    const { extend, ...planned } = calendar(deps);
    provide(LOGISTICS_DESK, {
      ...planned,
      ...batches(deps),
      ...reconciliation(deps),
      ...consignments(deps),
    });
    provide(MANIFEST, manifest(pool));
    provide(PROMISE_INPUTS, promiseInputs(pool));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'logistics', pool, form: FORM })],
      consumers: [stoppedPieces(pool)],
      bffs: [
        courierWebhook({
          feeds: secret === '' ? [] : [sampleFeed(secret)],
          scans: carrierScans(pool),
          synthetic: !deps.production,
          alarm: alarm ?? (() => undefined),
        }),
      ],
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
