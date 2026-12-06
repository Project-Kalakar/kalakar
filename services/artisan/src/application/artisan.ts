import type { Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, type Id } from '@kalakar/ids';
import {
  authorise,
  type ActionScope,
  type Authority,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import type { ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

/** Authorise the command against the artisan's actual cluster. */
export async function artisanAuthority(
  deps: ArtisanDeps,
  caller: Caller,
  ref: string,
  permission: Permission,
  scope?: Pick<ActionScope, 'craft' | 'valueMinor'>,
): Promise<{ id: Id<'artisan'>; clusterId: string; authority: Authority }> {
  if (!isDisplayId('artisan', ref)) throw new ArtisanError('ARTISAN.UNKNOWN');
  const id = fromDisplayId('artisan', ref);
  const { rows } = await deps.pool.query<{ cluster_id: string; is_synthetic: boolean }>(
    'SELECT cluster_id, is_synthetic FROM app.artisan WHERE artisan_id = $1',
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new ArtisanError('ARTISAN.UNKNOWN');
  const authority = await authorise(deps.access(), {
    caller,
    permission,
    scope: { ...scope, cluster: row.cluster_id },
  });
  if (row.is_synthetic !== authority.context.isSynthetic) throw new ArtisanError('ARTISAN.UNKNOWN');
  return { id, clusterId: row.cluster_id, authority };
}

/** One maker's craft and commercial changes use the same row lock. */
export async function lockArtisan(tx: Tx, artisanId: string): Promise<void> {
  const { rowCount } = await tx.query(
    'SELECT 1 FROM app.artisan WHERE artisan_id = $1 FOR UPDATE',
    [artisanId],
  );
  if (rowCount !== 1) throw new ArtisanError('ARTISAN.UNKNOWN');
}
