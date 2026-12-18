import { makerConfirmation } from './application/reliability.js';
import {
  AVAILABILITY,
  AVAILABILITY_CONFIDENCE,
  MAKER_CONFIRMATION,
  AVAILABILITY_PAYMENTS,
  PAYMENT_INTENTS,
  PIECE_TRAVEL,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM, type AvailabilityDeps } from './application/deps.js';
import { availabilityDesk } from './application/desk.js';
import { availabilityPayments } from './application/payments.js';
import { abandonmentSweep, holdSweep, stalenessSweep } from './application/sweeps.js';
import {
  seedConfidence,
  checkConfidence,
  refreshConfidence,
  reliabilityMirror,
  confidenceFor,
} from './application/confidence.js';
import { pieceMirror } from './events/mirror.js';

/**
 * SVC-08, availability and reservation (DM-11; decision 0089): the lock record per piece, a cart's
 * fifteen-minute hold, no timer once payment begins, and the sixty days. No Redis in the seed profile:
 * the reservation row decides (plan §B6).
 */
export const AVAILABILITY_MODULE: KalakarModule = {
  folder: 'services/availability',
  async seed({ env }) {
    if (environment(env) === 'production') return;
    const owner = createPool(databaseSettings(env, DATABASE, 'migrator'));
    try {
      await seedConfidence(owner, false);
    } finally {
      await owner.end();
    }
  },
  async start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: AvailabilityDeps = {
      pool,
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      payments: () => contracts.resolve(PAYMENT_INTENTS),
      production: environment(env) === 'production',
      alarm: alarm ?? (() => undefined),
    };
    try {
      await checkConfidence(deps);
      await refreshConfidence(deps);
    } catch (error) {
      await pool.end();
      throw error;
    }
    if (environment(env) !== 'production') provide(MAKER_CONFIRMATION, makerConfirmation(pool));
    provide(AVAILABILITY_CONFIDENCE, {
      read: (piece, view) => confidenceFor(deps, piece, view.includeSynthetic),
    });
    provide(AVAILABILITY, availabilityDesk(deps));
    provide(AVAILABILITY_PAYMENTS, availabilityPayments(deps));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'availability', pool, form: FORM })],
      consumers: [pieceMirror(deps), reliabilityMirror(deps)],
      jobs: [
        {
          name: 'availability.refresh_confidence',
          every: { kind: 'daily', hour: 2, minute: 15 },
          run: () => refreshConfidence(deps),
        },
        {
          name: 'availability.hold_sweep',
          every: { kind: 'interval', ms: 30_000 },
          run: () => holdSweep(deps),
        },
        // Blueprint §12: payments pending two hours, asked about every five minutes.
        {
          name: 'availability.abandonment_sweep',
          every: { kind: 'interval', ms: 5 * 60_000 },
          run: () => abandonmentSweep(deps),
        },
        // Blueprint §10: the nightly sweep of village stock unconfirmed for sixty days.
        {
          name: 'availability.staleness_sweep',
          every: { kind: 'daily', hour: 2, minute: 0 },
          run: () => stalenessSweep(deps),
        },
      ],
      health: [
        {
          name: 'availability',
          check: async () => {
            await pool.query('SELECT 1 FROM app.reservation_transition LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
