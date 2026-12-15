import { ACCESS, PRICING_DESK, STAFF, environment, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM, pricingDesk } from './application/desk.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';

/**
 * ENG-03, the pricing engine (DM-18 §08; task 2.42, decision 0087): rule configuration only. The
 * bands in force, the range a piece's price may take, and the crafts' classes by two founders.
 */
export const ENG_PRICING: KalakarModule = {
  folder: 'engines/pricing',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const owner = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
    provide(
      PRICING_DESK,
      pricingDesk({
        pool,
        owner,
        access: () => contracts.resolve(ACCESS),
        staff: () => contracts.resolve(STAFF),
        production: environment(env) === 'production',
      }),
    );
    return Promise.resolve({
      // Its outbox carries one thing: the audit record of a version put in force (DM-18 §03).
      outboxes: [postgresSource({ service: 'eng-pricing', pool, form: FORM })],
      health: [
        {
          name: 'eng_pricing',
          check: async () => {
            await pool.query('SELECT 1 FROM app.rule_version LIMIT 1');
          },
        },
      ],
      stop: async () => {
        await Promise.all([pool.end(), owner.end()]);
      },
    });
  },
};
