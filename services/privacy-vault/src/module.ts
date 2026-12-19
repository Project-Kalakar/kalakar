import {
  ACCESS,
  ContractError,
  NOTIFICATION_SUPPRESSION,
  ORDER_CLOSURE,
  PRIVACY_DESK,
  VAULT,
  type ContractResolver,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import type { Uuid } from '@kalakar/ids';
import type { VaultContract } from '@kalakar/privacy';
import { consentState } from './application/consent.js';
import { FORM, type VaultDeps } from './application/deps.js';
import { privacyDesk } from './application/desk.js';
import { principalOf } from './application/people.js';
import { VaultError } from './domain/errors.js';
import { detokenise, readOwn } from './application/detokenise.js';
import { blindIndex, tokenise } from './application/tokens.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { userRegistered, orderClosed } from './events/consumers.js';
import { keyName, keysFromEnv, type KeyProvider } from './infrastructure/keys/index.js';
import {
  checkReference,
  checkRegisters,
  seedReference,
  seedRegisters,
} from './infrastructure/seed.js';

const DATABASE = 'kalakar_vault';

/**
 * DM-01 §07 step 3, to SVC-15 when it runs (DM-16 §06), under the suppression pepper: never rotated
 * and not the search pepper. Without a name for that pepper an erasure cannot be carried out, and the
 * vault says so rather than shred a person it could still be told to contact.
 */
function suppressionPort(
  keys: KeyProvider,
  env: Readonly<Record<string, string | undefined>>,
  contracts: ContractResolver,
): VaultDeps['suppression'] {
  const pepperArn = keyName(keys, env, { pepper: 'suppression' });
  if (pepperArn === undefined || pepperArn === '') return undefined;
  return {
    pepperArn,
    record: async (request) => {
      let notification;
      try {
        notification = contracts.resolve(NOTIFICATION_SUPPRESSION);
      } catch (error) {
        if (error instanceof ContractError) throw new VaultError('PRIVACY.SUPPRESSION_UNAVAILABLE');
        throw error;
      }
      await notification.recordErasure(request);
    },
  };
}

export function vaultContract(deps: VaultDeps): VaultContract {
  return {
    tokenise: (service, request) => tokenise(deps, service, request),
    detokenise: (service, request) => detokenise(deps, service, request),
    readOwn: (service, request) => readOwn(deps, service, request),
    blindIndex: (service, tokenClass, value) => blindIndex(deps, service, tokenClass, value),
    consentState: (subject, purpose) => consentState(deps, subject, purpose),
    principalOf: async (types, ref) => {
      const found = await principalOf(deps, types, ref);
      return found === null ? null : { principalId: found.principalId as Uuid, type: found.type };
    },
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
    const suppression = suppressionPort(keys, env, contracts);
    const deps: VaultDeps = {
      pool,
      keys,
      access: () => contracts.resolve(ACCESS),
      ...(suppression === undefined ? {} : { suppression }),
    };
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
      consumers: [userRegistered(deps), orderClosed(deps, () => contracts.resolve(ORDER_CLOSURE))],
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
