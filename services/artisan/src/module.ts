import {
  ACCESS,
  ARTISAN_DESK,
  PRIVACY_DESK,
  STAFF,
  VAULT,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { authorise } from '@kalakar/permissions';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import { agreements } from './application/agreements.js';
import { listClusters } from './application/clusters.js';
import { consents } from './application/consents.js';
import { contactReads } from './application/contact.js';
import { artisanCrafts } from './application/crafts.js';
import { DATABASE, FORM, SERVICE } from './application/deps.js';
import { fieldOnboarding } from './application/onboarding.js';
import { payoutRates } from './application/payout-rates.js';
import { artisanProfile } from './application/profile.js';
import { artisanRoster } from './application/roster.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { artisanErasure, consentProjection } from './events/privacy.js';
import { seedClusters } from './infrastructure/seed.js';

/** SVC-02, Artisan (DM-05). */
export const ARTISAN: KalakarModule = {
  folder: 'services/artisan',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedClusters(env, DATABASE),
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const access = () => contracts.resolve(ACCESS);
    const deps = { pool, access, vault: vaultClient(SERVICE, () => contracts.resolve(VAULT)) };
    provide(ARTISAN_DESK, {
      ...fieldOnboarding(deps),
      ...artisanRoster(deps),
      ...contactReads(deps),
      ...artisanCrafts(deps),
      ...agreements(deps),
      ...consents(deps, () => contracts.resolve(PRIVACY_DESK)),
      ...payoutRates(deps, () => contracts.resolve(STAFF)),
      ...artisanProfile(deps, () => contracts.resolve(VAULT)),
      async selfRegistrationOpen() {
        const { rows } = await pool.query<{ engaged: boolean }>(
          "SELECT app.switch_engaged('artisan_self_registration') AS engaged",
        );
        return rows[0]?.engaged === false;
      },
      async listClusters(caller) {
        await authorise(contracts.resolve(ACCESS), { caller, permission: 'artisan.view' });
        return listClusters(pool);
      },
    });
    return Promise.resolve({
      outboxes: [postgresSource({ service: 'artisan', pool, form: FORM })],
      consumers: [consentProjection(pool), artisanErasure(pool)],
      health: [
        {
          name: 'artisan',
          check: async () => {
            await pool.query('SELECT 1 FROM app.cluster LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
