import { createPool, databaseSettings, transaction } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { DATABASE, OWNER } from '../application/deps.js';

const hubs = z
  .array(
    z.strictObject({
      code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
      name: z.string().trim().min(1).max(100),
      city: z.string().trim().min(1).max(100),
      pincode: z.string().regex(/^[1-9][0-9]{5}$/),
    }),
  )
  .refine((all) => new Set(all.map(({ code }) => code)).size === all.length);

/**
 * The hubs of a deployment, from `HUB_SEED`: reference the service reads and cannot write (DM-09
 * §13). Insert-if-absent, so running it again changes nothing.
 */
export async function seedHubs(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const json = env['HUB_SEED'];
  if (json === undefined || json.trim() === '') return;
  let items: z.infer<typeof hubs>;
  try {
    items = hubs.parse(JSON.parse(json));
  } catch {
    throw new Error('HUB_SEED must be a JSON array of valid, distinct hubs');
  }
  const pool = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(`SET LOCAL ROLE ${OWNER}`);
      for (const { code, name, city, pincode } of items) {
        await tx.query(
          `INSERT INTO app.hub (hub_id, hub_code, display_name, city, pincode)
           VALUES ($1, $2, $3, $4, $5) ON CONFLICT (hub_code) DO NOTHING`,
          [newUuidV7(), code, name, city, pincode],
        );
      }
    });
  } finally {
    await pool.end();
  }
}
