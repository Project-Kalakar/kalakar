import {
  ACCESS,
  CLUSTER_RHYTHM,
  LOGISTICS_DESK,
  ORDER_COMMANDS,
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
import { syncServiceability } from './application/serviceability.js';
import { standInCourier } from './application/stand-in-courier.js';
import { carrierScans } from './application/tracking.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { stoppedPieces } from './events/pieces.js';
import { sampleFeed } from './infrastructure/courier-feed.js';
import {
  seedStandInCourier,
  standInSource,
  standInWanted,
} from './infrastructure/serviceability-stand-in.js';

/** SVC-11, Batch and Logistics (DM-08). Built so far: the cluster calendar, and batches from the village
 * to the hub's door and their reconciliation, and parcels as their couriers tell of them (tasks
 * 2.01 to 2.05). */
export const LOGISTICS: KalakarModule = {
  folder: 'services/logistics',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedStandInCourier(env, environment(env) === 'production'),
  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps = {
      pool,
      access: () => contracts.resolve(ACCESS),
      clusters: () => contracts.resolve(CLUSTER_RHYTHM),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      paidOrder: async (piece: string, synthetic: boolean) => {
        const parcel = await contracts.resolve(ORDER_COMMANDS).parcelOf(piece);
        return parcel?.isSynthetic === synthetic ? parcel.order : null;
      },
      production: environment(env) === 'production',
    };
    const secret = env['COURIER_SAMPLE_SECRET'] ?? '';
    if (secret !== '' && deps.production) {
      throw new Error('COURIER_SAMPLE_SECRET: the sample courier is for development only');
    }
    // The pincode master: the aggregator's once there is one (2.07); a stand-in in development.
    const source = standInWanted(env, deps.production) ? standInSource() : null;
    const sync =
      source === null ? null : () => syncServiceability(deps, source).then(() => undefined);
    if (sync !== null) {
      // A laptop with no list yet gets one now rather than at night.
      void pool
        .query('SELECT 1 FROM app.serviceability_sync LIMIT 1')
        .then(({ rowCount }) => (rowCount === 0 ? sync() : undefined))
        .catch(() => undefined);
    }
    const { extend, ...planned } = calendar(deps);
    const { labelAs, ...parcels } = consignments(deps);
    const courier =
      source === null
        ? null
        : standInCourier({
            pool,
            orders: () => contracts.resolve(ORDER_COMMANDS),
            labelAs,
            scans: carrierScans(pool),
            alarm: alarm ?? (() => undefined),
          });
    provide(LOGISTICS_DESK, {
      ...planned,
      ...batches(deps),
      ...reconciliation(deps),
      ...parcels,
    });
    provide(MANIFEST, manifest(pool));
    provide(PROMISE_INPUTS, promiseInputs(pool));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'logistics', pool, form: FORM })],
      consumers: [stoppedPieces(pool), ...(courier === null ? [] : [courier.parcels])],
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
        // The stand-in courier carries each of its parcels a step a minute (decision 0099).
        ...(courier === null
          ? []
          : [
              {
                name: 'logistics.stand_in_courier',
                every: { kind: 'interval' as const, ms: 60_000 },
                run: courier.advance,
              },
            ]),
        // Plan §B9: the serviceability sync, nightly.
        ...(sync === null
          ? []
          : [
              {
                name: 'logistics-serviceability',
                every: { kind: 'daily' as const, hour: 3, minute: 0 },
                run: sync,
              },
            ]),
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
