import type { ArtisanContract, ArtisanStatus, ArtisanSummary } from '@kalakar/contracts';
import { isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { authorise } from '@kalakar/permissions';
import { ArtisanError } from '../domain/errors.js';
import { artisanAuthority } from './artisan.js';
import type { ArtisanDeps } from './deps.js';

interface SummaryRow {
  display_id: string;
  status: ArtisanStatus;
  status_reason_code: string | null;
  primary_craft: string | null;
  verified_at: Date;
}

// Only what the console lists by: never a token, a village, a place or a person who decided.
const summaryColumns = `a.display_id, a.status, a.status_reason_code, a.verified_at,
  c.craft_ref AS primary_craft`;
const primaryCraft = `LEFT JOIN app.artisan_craft c ON c.artisan_id = a.artisan_id AND c.is_primary`;

const toSummary = (row: SummaryRow): ArtisanSummary => ({
  artisan: row.display_id,
  status: row.status,
  statusReasonCode: row.status_reason_code,
  primaryCraft:
    row.primary_craft === null ? null : toDisplayId('craft', row.primary_craft as Id<'craft'>),
  verifiedAt: row.verified_at,
});

/** The console's reads of verified makers (checklist 1.74). */
export function artisanRoster(
  deps: ArtisanDeps,
): Pick<ArtisanContract, 'listArtisans' | 'viewArtisan'> {
  const { pool, access } = deps;
  return {
    async listArtisans(caller, clusterId) {
      if (!isUuidV7(clusterId)) throw new ArtisanError('ARTISAN.BAD_CLUSTER');
      const authority = await authorise(access(), {
        caller,
        permission: 'artisan.view',
        scope: { cluster: clusterId },
      });
      const { rows } = await pool.query<SummaryRow>(
        `SELECT ${summaryColumns} FROM app.artisan a ${primaryCraft}
          WHERE a.cluster_id = $1 AND a.is_synthetic = $2
          ORDER BY a.verified_at DESC, a.artisan_id DESC`,
        [clusterId, authority.context.isSynthetic],
      );
      return rows.map(toSummary);
    },
    async viewArtisan(caller, artisan) {
      const { id, clusterId } = await artisanAuthority(deps, caller, artisan, 'artisan.view');
      const { rows } = await pool.query<
        SummaryRow & {
          public_display_name: string | null;
          public_village: string | null;
          public_story: string | null;
        }
      >(
        `SELECT ${summaryColumns}, a.public_display_name, a.public_village, a.public_story
           FROM app.artisan a ${primaryCraft} WHERE a.artisan_id = $1`,
        [id],
      );
      const [row] = rows;
      if (row === undefined) throw new ArtisanError('ARTISAN.UNKNOWN');
      return {
        ...toSummary(row),
        clusterId,
        publicProfile: {
          displayName: row.public_display_name,
          village: row.public_village,
          story: row.public_story,
        },
      };
    },
  };
}
