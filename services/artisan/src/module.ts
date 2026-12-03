import { ACCESS, ARTISAN_DESK, type KalakarModule } from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { authorise } from '@kalakar/permissions';
import { listClusters } from './application/clusters.js';
import { seedClusters } from './infrastructure/seed.js';

const DATABASE = 'kalakar_artisan';

/** SVC-02, Artisan (DM-05). */
export const ARTISAN: KalakarModule = {
  folder: 'services/artisan',
  seed: ({ env }) => seedClusters(env, DATABASE),
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(ARTISAN_DESK, {
      async listClusters(caller) {
        await authorise(contracts.resolve(ACCESS), { caller, permission: 'artisan.view' });
        return listClusters(pool);
      },
    });
    return Promise.resolve({
      health: [
        {
          name: 'artisan',
          check: async () => {
            await pool.query('SELECT 1 FROM app.cluster LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
