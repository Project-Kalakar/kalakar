import { createPool, databaseSettings, transaction } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { z } from 'zod';

const clusters = z
  .array(
    z.strictObject({
      code: z.string().regex(/^[A-Z]{3,8}$/),
      name: z.string().trim().min(1),
      stateCode: z.string().regex(/^[A-Z]{2}$/),
      district: z.string().trim().min(1),
      batchWeekday: z.int().min(1).max(7),
      openedAt: z.iso.date(),
    }),
  )
  .refine((items) => new Set(items.map(({ code }) => code)).size === items.length);

export async function seedClusters(
  env: Readonly<Record<string, string | undefined>>,
  database: string,
): Promise<void> {
  const json = env['ARTISAN_CLUSTER_SEED'];
  if (json === undefined || json.trim() === '') return;
  let items: z.infer<typeof clusters>;
  try {
    items = clusters.parse(JSON.parse(json));
  } catch {
    throw new Error('ARTISAN_CLUSTER_SEED must be a JSON array of valid, distinct clusters');
  }
  if (items.length === 0) return;
  const pool = createPool({ ...databaseSettings(env, database, 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query('SET LOCAL ROLE kalakar_artisan_owner');
      for (const item of items) {
        await tx.query(
          `INSERT INTO app.cluster
             (cluster_id, cluster_code, cluster_name, state_code, district, batch_weekday, opened_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (cluster_code) DO NOTHING`,
          [
            newUuidV7(),
            item.code,
            item.name,
            item.stateCode,
            item.district,
            item.batchWeekday,
            item.openedAt,
          ],
        );
      }
    });
  } finally {
    await pool.end();
  }
}
