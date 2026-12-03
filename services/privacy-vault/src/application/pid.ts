import { transaction } from '@kalakar/db';
import type { Subject } from '@kalakar/privacy';
import { pid } from '../domain/crypto.js';
import { VaultError } from '../domain/errors.js';
import { nowOf, type VaultDeps } from './deps.js';
import { lockPerson } from './people.js';
import { holdKey, refuseUnlessActive, storedDek } from './tokens.js';

/**
 * Mints a person's pseudonym for one purpose (DM-01 §06): sixteen bytes, the same each time, sharing
 * nothing with any other purpose's. The key is made on the first call and destroyed at erasure, and
 * with it every purpose's pseudonym at once. It encrypts nothing.
 *
 * Nothing consumes a `_pid` yet (DM-17 §13), so no service is given this call.
 */
export async function mintPid(deps: VaultDeps, subject: Subject, purpose: string): Promise<Buffer> {
  if (!/^[a-z][a-z_.]{2,39}$/.test(purpose)) throw new VaultError('PRIVACY.BAD_PURPOSE');
  const retentionClass = 'pseudonymous';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const held = await holdKey(deps, subject, retentionClass);
    if (held === null) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
    try {
      const stored = await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const principal = await lockPerson(tx, subject);
        if (principal === null) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
        refuseUnlessActive(principal);
        return storedDek(tx, principal, retentionClass, held.fresh, nowOf(deps));
      });
      if (stored === held.dekId) return pid(held.key, purpose, held.principalId);
    } finally {
      held.key.fill(0);
    }
  }
  throw new VaultError('PRIVACY.KEYS_BUSY');
}
