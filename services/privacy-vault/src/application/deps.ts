import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import type { KeyProvider } from '../infrastructure/keys/index.js';

export const SERVICE = 'SVC-20';
export const FORM = formOf('kalakar_vault');

export interface VaultDeps {
  readonly pool: Pool;
  readonly keys: KeyProvider;
  /** SVC-01, resolved when it is asked: services start in any order. */
  readonly access: () => AccessContract;
  /** SVC-15's record of people never to be contacted again. Absent until it is built (stage 2). */
  readonly suppression?: SuppressionPort;
  readonly now?: () => Date;
}

/**
 * The synchronous command of DM-01 §07 step 3. The digests are written in SVC-15 before any key is
 * destroyed, because afterwards they can never be computed. Idempotent on the digest.
 */
export interface SuppressionPort {
  /** The suppression pepper, which is never rotated and is not the search pepper. */
  readonly pepperArn: string;
  /** Each contact point as its kind and digest, for the rights request being carried out. */
  readonly record: (request: {
    readonly requestRef: string;
    readonly contacts: readonly {
      readonly kind: 'phone' | 'email';
      readonly digest: Buffer;
    }[];
  }) => Promise<void>;
}

export const nowOf = (deps: VaultDeps): Date => deps.now?.() ?? new Date();
