import type { ArtisanPageContract, PublicArtisan } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';

const MOST = 500;

interface Row {
  artisan_id: string;
  public_display_name: string | null;
  public_village: string | null;
  public_story: string | null;
  is_synthetic: boolean;
  crafts: string[] | null;
}

/**
 * What the buyer site reads of a maker (task 1.54): the consented public projection (DM-05 §10),
 * nulled when consent is withdrawn, and the crafts they practise. A suspended maker is left out:
 * their pieces are unlisted too (decision 0065).
 */
export function artisanPage(pool: Pool): ArtisanPageContract {
  return {
    async makers(refs, view) {
      const ids = [...new Set(refs)]
        .filter((ref) => isDisplayId('artisan', ref))
        .slice(0, MOST)
        .map((ref) => fromDisplayId('artisan', ref));
      if (ids.length === 0) return [];
      const { rows } = await pool.query<Row>(
        `SELECT a.artisan_id, a.public_display_name, a.public_village, a.public_story, a.is_synthetic,
                (SELECT array_agg(c.craft_ref::text ORDER BY c.is_primary DESC, c.recorded_at)
                   FROM app.artisan_craft c
                  WHERE c.artisan_id = a.artisan_id AND c.craft_retired_at IS NULL) AS crafts
           FROM app.artisan a
          WHERE a.artisan_id = ANY($1::uuid[]) AND a.status <> 'suspended'
            AND ($2 OR NOT a.is_synthetic)`,
        [ids, view.includeSynthetic],
      );
      return rows.map((row): PublicArtisan => ({
        artisan: toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
        maker:
          row.public_display_name === null
            ? { kind: 'not_shown' }
            : {
                kind: 'shown',
                displayName: row.public_display_name,
                village: row.public_village,
                story: row.public_story,
              },
        crafts: (row.crafts ?? []).map((craft) => toDisplayId('craft', craft as Id<'craft'>)),
        isSynthetic: row.is_synthetic,
      }));
    },
  };
}
