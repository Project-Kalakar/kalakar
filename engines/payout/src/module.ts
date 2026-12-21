import { authorise } from '@kalakar/permissions';
import { stuckProcesses } from '@kalakar/sagas';
import {
  STUCK_PAYOUTS,
  ACCESS,
  PAYOUT_ENGINE,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { DATABASE, type PayoutEngineDeps } from './application/deps.js';
import { payoutEngine, releaseRun } from './application/due.js';
import { deliveries, payouts } from './application/watch.js';

/**
 * ENG-05, the payout engine (DM-18 §10; tasks 2.43, 2.44). Under decision 0086 it watches the
 * ledger, which schedules and pays each piece's payout itself (decision 0083): a saga per (order,
 * piece) from the delivery to the payment, the seven-day promise as its deadline, every failure in
 * the exception queue, and the list of payouts due within 48 hours.
 */
export const ENG_PAYOUT: KalakarModule = {
  folder: 'engines/payout',
  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: PayoutEngineDeps = {
      pool,
      access: () => contracts.resolve(ACCESS),
      production: environment(env) === 'production',
      alarm: alarm ?? (() => undefined),
    };
    provide(STUCK_PAYOUTS, {
      async read(caller) {
        const { context } = await authorise(deps.access(), { caller, permission: 'payout.view' });
        return stuckProcesses(pool, context.isSynthetic);
      },
    });
    provide(PAYOUT_ENGINE, payoutEngine(deps));
    return Promise.resolve({
      consumers: [deliveries(deps), payouts(deps)],
      // Plan §B9: hourly. The release time is 11:00 in India; the run after it closes the windows.
      jobs: [
        {
          name: 'eng_payout.due',
          every: { kind: 'interval', ms: 3_600_000 },
          run: () => releaseRun(deps),
        },
      ],
      health: [
        {
          name: 'eng_payout',
          check: async () => {
            await pool.query('SELECT 1 FROM app.saga_kind LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
