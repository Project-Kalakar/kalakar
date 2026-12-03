import type { ContractResolver, Enrolment } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { newId, toDisplayId } from '@kalakar/ids';
import { Personal } from '@kalakar/privacy';
import { createFirstAdmin } from './application/accounts.js';
import { DATABASE } from './application/deps.js';
import { identityDeps } from './module.js';

/** The command a founder runs once on the server (DM-02 §15): see hosts/seed. */
export async function firstAdmin(
  env: Readonly<Record<string, string | undefined>>,
  contracts: ContractResolver,
  given: { readonly email: string; readonly fullName: string; readonly password: string },
): Promise<Enrolment> {
  const pool = createPool({ ...databaseSettings(env, DATABASE), max: 1 });
  try {
    return await createFirstAdmin(
      identityDeps(env, pool, contracts),
      {
        email: Personal.of(given.email),
        fullName: Personal.of(given.fullName),
        password: Personal.of(given.password),
      },
      toDisplayId('req', newId('req')),
    );
  } finally {
    await pool.end();
  }
}
