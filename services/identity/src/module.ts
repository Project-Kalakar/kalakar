import {
  ACCESS,
  ACCESS_TOKENS,
  BUYER_AUTH,
  environment,
  STAFF,
  VAULT,
  type ContractResolver,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings, type Pool } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import {
  accessContract,
  buyerAuthContract,
  staffContract,
  tokenVerifier,
} from './application/contract.js';
import { DATABASE, FORM, SERVICE, type IdentityDeps } from './application/deps.js';
import { PASSWORD_COSTS } from './domain/password.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { erasureCompleted } from './events/consumers.js';
import { accessTokensFromEnv } from './infrastructure/access-token.js';
import { googleFromEnv } from './infrastructure/google.js';
import { pwnedPasswords } from './infrastructure/leaked.js';
import { secretsFromEnv } from './infrastructure/secrets/index.js';
import { checkCatalogue, checkRoles, seedRoles, syncCatalogue } from './infrastructure/seed.js';

type Env = Readonly<Record<string, string | undefined>>;

export function identityDeps(env: Env, pool: Pool, contracts: ContractResolver): IdentityDeps {
  return {
    pool,
    vault: vaultClient(SERVICE, () => contracts.resolve(VAULT)),
    secrets: secretsFromEnv(env),
    leaked: pwnedPasswords(),
    tokens: accessTokensFromEnv(env),
    isSynthetic: environment(env) !== 'production',
    costs: PASSWORD_COSTS,
  };
}

/** SVC-01, identity and access (DM-02). */
export const IDENTITY: KalakarModule = {
  folder: 'services/identity',
  auditActions: AUDIT_ACTIONS,

  async seed({ env }) {
    const added = await syncCatalogue(env);
    const pool = createPool({ ...databaseSettings(env, DATABASE), max: 1 });
    try {
      await seedRoles(pool, added, new Date());
      await checkCatalogue(pool);
      await checkRoles(pool);
    } finally {
      await pool.end();
    }
  },

  async start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    try {
      const deps = identityDeps(env, pool, contracts);
      await checkCatalogue(pool);
      await checkRoles(pool);
      provide(ACCESS, accessContract(deps));
      provide(STAFF, staffContract(deps));
      provide(BUYER_AUTH, buyerAuthContract({ ...deps, google: googleFromEnv(env) }));
      provide(ACCESS_TOKENS, tokenVerifier(deps));
    } catch (error) {
      await pool.end();
      throw error;
    }
    return {
      // ArtisanVerified waits for R-0015: a consumer that cannot act on it would only mark it done.
      consumers: [erasureCompleted({ pool })],
      outboxes: [postgresSource({ service: 'identity', pool, form: FORM })],
      health: [
        {
          name: 'identity',
          check: async () => {
            await pool.query('SELECT 1');
          },
        },
      ],
      stop: () => pool.end(),
    };
  },
};
