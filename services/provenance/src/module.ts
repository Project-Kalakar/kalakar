import { ACCESS, PROVENANCE_DESK, PROVENANCE_PAGE, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { DATABASE, FORM } from './application/deps.js';
import { provenanceDesk } from './application/desk.js';
import { verifyDaily } from './application/verify.js';
import { provenancePage } from './application/page.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import {
  batchDeparted,
  chainGenesis,
  hubRecorded,
  makerProjection,
  makingRecorded,
  readinessReported,
  withheldAssets,
} from './events/consumers.js';

/** SVC-04, Provenance (DM-07). */
export const PROVENANCE: KalakarModule = {
  folder: 'services/provenance',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(PROVENANCE_DESK, provenanceDesk({ pool, access: () => contracts.resolve(ACCESS) }));
    provide(PROVENANCE_PAGE, provenancePage(pool));
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'provenance', pool, form: FORM })],
      consumers: [
        chainGenesis(pool),
        makerProjection(pool),
        makingRecorded(pool),
        withheldAssets(pool),
        readinessReported(pool),
        batchDeparted(pool),
        hubRecorded(pool),
      ],
      jobs: [
        {
          name: 'provenance.verify_chains',
          every: { kind: 'daily', hour: 3, minute: 45 },
          run: () => verifyDaily(pool, alarm),
        },
      ],
      health: [
        {
          name: 'provenance',
          check: async () => {
            await pool.query('SELECT 1 FROM app.provenance_event_type LIMIT 1');
          },
        },
      ],
      async stop() {
        await pool.end();
      },
    });
  },
};
