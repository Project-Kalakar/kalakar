import { ACCESS, AUDIT_TRAIL, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { auditTrail } from './application/trail.js';
import { ingest } from './events/consumer.js';
import { registerActions } from './infrastructure/registry.js';

const DATABASE = 'kalakar_audit';

/**
 * SVC-18, audit (DM-17, the PostgreSQL half). It publishes nothing and has no outbox. The nightly
 * seal and its anchor are stage 4.
 */
export const AUDIT: KalakarModule = {
  folder: 'services/audit',

  async seed({ env, auditActions }) {
    await registerActions(env, auditActions);
  },

  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(
      AUDIT_TRAIL,
      auditTrail(pool, () => contracts.resolve(ACCESS)),
    );
    return Promise.resolve({
      consumers: [ingest(pool)],
      health: [
        {
          name: 'audit',
          check: async () => {
            await pool.query('SELECT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
