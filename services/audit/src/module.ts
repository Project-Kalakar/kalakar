import { ACCESS, AUDIT_TRAIL, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { sealJobs } from './application/anchor.js';
import { previousDay, verifyDay } from './application/verify.js';
import { auditTrail } from './application/trail.js';
import { ingest } from './events/consumer.js';
import { registerActions } from './infrastructure/registry.js';

const DATABASE = 'kalakar_audit';

/**
 * SVC-18, audit (DM-17, the PostgreSQL half). It publishes nothing and has no outbox.
 */
export const AUDIT: KalakarModule = {
  folder: 'services/audit',

  async seed({ env, auditActions }) {
    await registerActions(env, auditActions);
  },

  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(
      AUDIT_TRAIL,
      auditTrail(pool, () => contracts.resolve(ACCESS)),
    );
    return Promise.resolve({
      consumers: [ingest(pool)],
      jobs: [
        ...sealJobs(pool, env, alarm),
        {
          name: 'audit.verify_day',
          every: { kind: 'daily', hour: 3, minute: 15 },
          async run() {
            await verifyDay(pool, await previousDay(pool), alarm);
          },
        },
      ],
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
