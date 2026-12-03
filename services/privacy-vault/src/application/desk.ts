import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import { authorise, guarded, type Authority } from '@kalakar/permissions';
import type { ConsentInput, PrivacyDesk } from '@kalakar/privacy';
import { VaultError } from '../domain/errors.js';
import { draftNotice, publishNotice, recordConsent } from './consent.js';
import type { VaultDeps } from './deps.js';
import { approve, assessScope, close, complete, execute, lodge, openRequests } from './rights.js';

/** The vault's guarded commands. Nothing else reaches the functions they call. */
export function privacyDesk(deps: VaultDeps): PrivacyDesk {
  const { access } = deps;
  // The two people are on the request's own row, which refuses one person as both (DM-01 §09).
  const ownRow = () => ({ dualControl: 'own_row' as const });
  return {
    draftNotice: guarded(access, 'privacy.notice.publish', async (authority, input) => {
      await draftNotice(deps, authority, input);
    }),
    publishNotice: guarded(access, 'privacy.notice.publish', (authority, input) =>
      publishNotice(deps, authority, input),
    ),
    recordOwnConsent: guarded(access, 'account.self.manage', async (authority, input) => {
      refuseUnlessOwn(authority, input);
      return recordConsent(deps, authority, input);
    }),
    recordArtisanConsent: guarded(access, 'artisan.consent.manage', async (authority, input) => {
      if (input.subject.type !== 'artisan') throw new VaultError('PRIVACY.NOT_OWN');
      return recordConsent(deps, authority, input);
    }),
    lodge: guarded(access, 'privacy.rights.lodge', (authority, input) =>
      lodge(deps, authority, input),
    ),
    async openRequests(caller) {
      await authorise(access(), { caller, permission: 'privacy.rights.lodge' });
      return openRequests(deps);
    },
    assessScope: guarded(access, 'privacy.rights.lodge', (authority, ref) =>
      assessScope(deps, authority, ref),
    ),
    approve: guarded(
      access,
      'privacy.erasure.approve',
      (authority, ref) => approve(deps, authority, ref),
      ownRow,
    ),
    execute: guarded(
      access,
      'privacy.erasure.execute',
      (authority, ref) => execute(deps, authority, ref),
      ownRow,
    ),
    complete: guarded(access, 'privacy.rights.lodge', (authority, ref) =>
      complete(deps, authority, ref),
    ),
    close: guarded(access, 'privacy.rights.lodge', (authority, input) =>
      close(deps, authority, input),
    ),
  };
}

/** A buyer's vault subject is their account: only they speak for it here. */
function refuseUnlessOwn(authority: Authority, input: ConsentInput): void {
  const { actor } = authority.context;
  const own =
    isDisplayId('user', actor) &&
    input.subject.type !== 'artisan' &&
    fromDisplayId('user', actor) === input.subject.ref;
  if (!own) throw new VaultError('PRIVACY.NOT_OWN');
}
