import { writeAudit } from '@kalakar/audit';
import type { ArtisanContract, ArtisanCraft } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { fromDisplayId, isDisplayId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { artisanAuthority, lockArtisan } from './artisan.js';
import { FORM, SERVICE, type ArtisanDeps } from './deps.js';
import { ArtisanError } from '../domain/errors.js';

interface CraftRow {
  craft_ref: string;
  is_primary: boolean;
  years_in_craft: number | null;
  craft_retired_at: Date | null;
}

const columns = 'craft_ref, is_primary, years_in_craft, craft_retired_at';
const toCraft = (row: CraftRow): ArtisanCraft => ({
  craft: toDisplayId('craft', row.craft_ref as Id<'craft'>),
  isPrimary: row.is_primary,
  yearsInCraft: row.years_in_craft,
  retiredAt: row.craft_retired_at,
});

export function artisanCrafts(deps: ArtisanDeps): Pick<ArtisanContract, 'listCrafts' | 'setCraft'> {
  const { pool } = deps;
  return {
    async listCrafts(caller, artisan) {
      const { id } = await artisanAuthority(deps, caller, artisan, 'artisan.view');
      const { rows } = await pool.query<CraftRow>(
        `SELECT ${columns} FROM app.artisan_craft WHERE artisan_id = $1
         ORDER BY is_primary DESC, craft_ref`,
        [id],
      );
      return rows.map(toCraft);
    },
    async setCraft(caller, { artisan, craft, yearsInCraft, makePrimary = false }) {
      if (!isDisplayId('craft', craft)) throw new ArtisanError('ARTISAN.BAD_CRAFT');
      if (
        yearsInCraft !== null &&
        (!Number.isInteger(yearsInCraft) || yearsInCraft < 0 || yearsInCraft > 90)
      ) {
        throw new ArtisanError('ARTISAN.BAD_CRAFT_YEARS');
      }
      const craftId = fromDisplayId('craft', craft);
      const { id, authority } = await artisanAuthority(deps, caller, artisan, 'artisan.create', {
        craft: craftId,
      });
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await lockArtisan(tx, id);
        const { rows } = await tx.query<CraftRow>(
          `SELECT ${columns} FROM app.artisan_craft WHERE artisan_id = $1
            AND (craft_ref = $2 OR is_primary) FOR UPDATE`,
          [id, craftId],
        );
        const prior = rows.find((row) => row.craft_ref === craftId);
        const currentPrimary = rows.find((row) => row.is_primary);
        if (prior?.craft_retired_at) throw new ArtisanError('ARTISAN.CRAFT_RETIRED');
        const isPrimary = makePrimary || prior?.is_primary === true;
        if (currentPrimary === undefined && !isPrimary)
          throw new ArtisanError('ARTISAN.PRIMARY_REQUIRED');
        if (prior?.is_primary === isPrimary && prior.years_in_craft === yearsInCraft)
          return toCraft(prior);
        if (isPrimary && currentPrimary !== undefined && currentPrimary.craft_ref !== craftId) {
          await tx.query(
            'UPDATE app.artisan_craft SET is_primary = false WHERE artisan_id = $1 AND is_primary',
            [id],
          );
        }
        const { rows: written } = await tx.query<CraftRow>(
          `INSERT INTO app.artisan_craft (artisan_craft_id, artisan_id, craft_ref, is_primary, years_in_craft)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (artisan_id, craft_ref) DO UPDATE
             SET is_primary = EXCLUDED.is_primary, years_in_craft = EXCLUDED.years_in_craft
           RETURNING ${columns}`,
          [newUuidV7(), id, craftId, isPrimary, yearsInCraft],
        );
        const [updated] = written;
        if (updated === undefined) throw new ArtisanError('ARTISAN.CRAFT_NOT_SAVED');
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'artisan',
          entityId: artisan,
          action: 'craft_set',
          change: {
            kind: 'update',
            before: {
              craft_id: prior === undefined ? null : craft,
              is_primary: prior?.is_primary.toString() ?? null,
              years_in_craft: prior?.years_in_craft?.toString() ?? null,
            },
            after: {
              craft_id: craft,
              is_primary: updated.is_primary.toString(),
              years_in_craft: updated.years_in_craft?.toString() ?? null,
            },
          },
        });
        return toCraft(updated);
      });
    },
  };
}
