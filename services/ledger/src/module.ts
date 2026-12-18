import {
  ACCESS,
  LEDGER_DESK,
  PIECE_TERMS,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM, type LedgerDeps } from './application/deps.js';
import { ledgerDesk } from './application/desk.js';
import { trialBalance } from './application/proof.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { delivery, invoicing, money } from './events/consumers.js';
import { seedBooks } from './infrastructure/seed.js';

/** SVC-13, Ledger & Payout (DM-03): the books, what makers are owed, the reserve, the daily proof. */
export const LEDGER: KalakarModule = {
  folder: 'services/ledger',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedBooks(env),
  start({ env, contracts, provide, alarm, testBusinessTime }) {
    if (testBusinessTime !== undefined && environment(env) !== 'test')
      throw new Error('LEDGER.TEST_CLOCK');
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: LedgerDeps = {
      ...(testBusinessTime === undefined ? {} : { now: testBusinessTime }),
      pool,
      access: () => contracts.resolve(ACCESS),
      terms: () => contracts.resolve(PIECE_TERMS),
      production: environment(env) === 'production',
      alarm: alarm ?? (() => undefined),
    };
    provide(LEDGER_DESK, ledgerDesk(deps));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'ledger', pool, form: FORM })],
      consumers: [invoicing(deps), delivery(deps), money(deps)],
      // Plan §B9: once a day, after India's midnight has closed the day before.
      jobs: [
        {
          name: 'ledger.trial_balance',
          every: { kind: 'daily', hour: 0, minute: 30 },
          run: async () => {
            await trialBalance(deps);
          },
        },
      ],
      health: [
        {
          name: 'ledger',
          check: async () => {
            await pool.query('SELECT 1 FROM app.reserve_balance LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
