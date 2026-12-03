import { ACCESS, PRIVACY_DESK, VAULT, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import type { VaultContract } from '@kalakar/privacy';
import { consentState } from './application/consent.js';
import { FORM, type VaultDeps } from './application/deps.js';
import { privacyDesk } from './application/desk.js';
import { detokenise } from './application/detokenise.js';
import { blindIndex, tokenise } from './application/tokens.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { userRegistered } from './events/consumers.js';
import { keysFromEnv } from './infrastructure/keys/index.js';
import {
  checkReference,
  checkRegisters,
  seedReference,
  seedRegisters,
} from './infrastructure/seed.js';

const DATABASE = 'kalakar_vault';

export function vaultContract(deps: VaultDeps): VaultContract {
  return {
    tokenise: (service, request) => tokenise(deps, service, request),
    detokenise: (service, request) => detokenise(deps, service, request),
    blindIndex: (service, tokenClass, value) => blindIndex(deps, service, tokenClass, value),
    consentState: (subject, purpose) => consentState(deps, subject, purpose),
  };
}

/** SVC-20, the privacy vault (DM-01). */
export const PRIVACY_VAULT: KalakarModule = {
  folder: 'services/privacy-vault',
  auditActions: AUDIT_ACTIONS,

  async seed({ env }) {
    const keys = keysFromEnv(env);
    await seedReference(env);
    const pool = createPool({ ...databaseSettings(env, DATABASE), max: 1 });
    try {
      await seedRegisters(pool, keys, env, new Date());
    } finally {
      await pool.end();
    }
  },

  async start({ env, contracts, provide }) {
    const keys = keysFromEnv(env);
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: VaultDeps = { pool, keys, access: () => contracts.resolve(ACCESS) };
    try {
      await checkReference(pool);
      await checkRegisters(pool, keys);
    } catch (error) {
      await pool.end();
      throw error;
    }
    provide(VAULT, vaultContract(deps));
    provide(PRIVACY_DESK, privacyDesk(deps));
    return {
      outboxes: [postgresSource({ service: 'privacy-vault', pool, form: FORM })],
      consumers: [userRegistered(deps)],
      health: [
        {
          name: 'privacy-vault',
          check: async () => {
            await pool.query('SELECT 1');
          },
        },
      ],
      stop: () => pool.end(),
    };
  },
};
