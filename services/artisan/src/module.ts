import {
  ACCESS,
  SUPPLY_FIGURES,
  type BusinessMonth,
  ARTISAN_DESK,
  ARTISAN_PAGE,
  CLUSTER_RHYTHM,
  MAKER_RATE,
  PRIVACY_DESK,
  STAFF,
  VAULT,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { sampleSupply } from './application/supply.js';
import { authorise, guarded } from '@kalakar/permissions';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import { recomputeReliability } from './application/reliability.js';
import { agreements } from './application/agreements.js';
import { listClusters } from './application/clusters.js';
import { makerRate } from './application/maker-rate.js';
import { consents } from './application/consents.js';
import { contactReads } from './application/contact.js';
import { artisanCrafts } from './application/crafts.js';
import { DATABASE, FORM, SERVICE } from './application/deps.js';
import { fieldIntake, fieldKeyFromEnv } from './application/field.js';
import { fieldOnboarding } from './application/onboarding.js';
import { artisanPage } from './application/page.js';
import { payoutRates } from './application/payout-rates.js';
import { artisanProfile } from './application/profile.js';
import { registrationControls } from './application/switches.js';
import { artisanRoster } from './application/roster.js';
import { agreementScans } from './application/scans.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { artisanErasure, consentProjection } from './events/privacy.js';
import { scanStoreFromEnv } from './infrastructure/scans.js';
import { seedClusters } from './infrastructure/seed.js';

/** SVC-02, Artisan (DM-05). */
export const ARTISAN: KalakarModule = {
  folder: 'services/artisan',
  auditActions: AUDIT_ACTIONS,
  seed: ({ env }) => seedClusters(env, DATABASE),
  async start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const access = () => contracts.resolve(ACCESS);
    const deps = { pool, access, vault: vaultClient(SERVICE, () => contracts.resolve(VAULT)) };
    // Signed agreements' scans, in Artisan's own bucket (decision 0044); off when none is set.
    const scans = scanStoreFromEnv(env, environment(env) === 'production');
    if (scans !== null) {
      try {
        await scans.check();
      } catch (error) {
        scans.close();
        await pool.end();
        throw error;
      }
    }
    // Field intake with no signal (1.76): off when no field key is set.
    let fieldKey;
    try {
      fieldKey = await fieldKeyFromEnv(env);
    } catch (error) {
      scans?.close();
      await pool.end();
      throw error;
    }
    const onboarding = fieldOnboarding(deps);
    provide(SUPPLY_FIGURES, {
      read: guarded(access, 'artisan.view', ({ context }, month: BusinessMonth) =>
        environment(env) === 'production' || !context.isSynthetic
          ? Promise.resolve(null)
          : sampleSupply(pool, month),
      ),
    });
    provide(ARTISAN_PAGE, artisanPage(pool));
    provide(MAKER_RATE, makerRate(pool));
    provide(CLUSTER_RHYTHM, {
      clusters: async () =>
        (await listClusters(pool)).map(({ id, name, batchWeekday, status }) => ({
          id,
          name,
          batchWeekday,
          active: status === 'active',
        })),
    });
    provide(ARTISAN_DESK, {
      ...onboarding,
      ...fieldIntake({ ...deps, fieldKey }, onboarding.captureFieldApplicant),
      ...artisanRoster(deps),
      ...registrationControls(deps, environment(env) === 'production'),
      ...contactReads(deps),
      ...artisanCrafts(deps),
      ...agreements(deps),
      ...agreementScans({ ...deps, scans }),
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
    return {
      jobs:
        environment(env) === 'production'
          ? []
          : [
              {
                name: 'artisan.reliability',
                every: { kind: 'daily', hour: 1, minute: 45 },
                run: () =>
                  recomputeReliability(
                    pool,
                    contracts,
                    environment(env) === 'production',
                    new Date(),
                  ),
              },
            ],
      outboxes: [postgresSource({ service: 'artisan', pool, form: FORM })],
      consumers: [consentProjection(pool), artisanErasure(pool)],
      health: [
        {
          name: 'artisan',
          check: async () => {
            await pool.query('SELECT 1 FROM app.cluster LIMIT 1');
          },
        },
        scans === null
          ? { name: 'artisan-agreements', off: true, check: () => Promise.resolve() }
          : { name: 'artisan-agreements', check: scans.check },
        fieldKey === null
          ? { name: 'artisan-field-intake', off: true, check: () => Promise.resolve() }
          : { name: 'artisan-field-intake', check: () => Promise.resolve() },
      ],
      async stop() {
        scans?.close();
        await pool.end();
      },
    };
  },
};
