import type { ClientInfo } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { VaultClient } from '@kalakar/privacy';
import type { PasswordCosts } from '../domain/password.js';
import type { AccessTokens } from '../infrastructure/access-token.js';
import type { LeakedPasswords } from '../infrastructure/leaked.js';
import type { SecretStore } from '../infrastructure/secrets/index.js';

export const SERVICE = 'SVC-01';
export const DATABASE = 'kalakar_identity';
export const FORM = formOf(DATABASE);
export const TOPIC = 'kalakar.identity.user.v1';

export interface IdentityDeps {
  readonly pool: Pool;
  readonly vault: VaultClient;
  readonly secrets: SecretStore;
  readonly leaked: LeakedPasswords;
  readonly tokens: AccessTokens;
  /** False only in production: every account made anywhere else is synthetic (decision 0019). */
  readonly isSynthetic: boolean;
  readonly costs: PasswordCosts;
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<IdentityDeps, 'now'>): Date => deps.now?.() ?? new Date();

export type { ClientInfo };
