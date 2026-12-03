import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import type { VaultClient } from '@kalakar/privacy';

export const SERVICE = 'SVC-02';
export const DATABASE = 'kalakar_artisan';
export const FORM = formOf(DATABASE);

export interface ArtisanDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  readonly vault: VaultClient;
}
