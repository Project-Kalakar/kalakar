import { CATALOGUE_FEED, SEARCH, environment, type KalakarModule } from '@kalakar/contracts';
import { createMongo } from '@kalakar/mongo';
import { ensureProjection, projection } from './projection.js';

/**
 * SVC-06 in the seed (plan §B6, decision 0068): a MongoDB text index behind the Search contract,
 * in a database of its own (`kalakar_search`), holding a projection of published listings rebuilt
 * from Catalogue at any time. Without `SEARCH_MONGODB_URI` it is off and finds nothing, which its
 * health says; in production only on purpose (`SEARCH_OFF=true`).
 */
export const SEARCH_MODULE: KalakarModule = {
  folder: 'services/search',
  async start({ env, contracts, provide }) {
    const uri = env['SEARCH_MONGODB_URI']?.trim();
    if (!uri) {
      if (environment(env) === 'production' && env['SEARCH_OFF'] !== 'true') {
        throw new Error('SEARCH.NOT_CONFIGURED');
      }
      provide(SEARCH, { searchListings: () => Promise.resolve([]) });
      return { health: [{ name: 'search', off: true, check: () => Promise.resolve() }] };
    }
    const mongo = createMongo({ uri, database: 'kalakar_search' });
    try {
      await ensureProjection(mongo.db);
    } catch (error) {
      await mongo.close();
      throw error;
    }
    const { consumer, rebuild, search } = projection(mongo.db, () =>
      contracts.resolve(CATALOGUE_FEED),
    );
    provide(SEARCH, search);
    return {
      consumers: [consumer],
      // DM-15 §12: the projection is rebuilt from its owner; here once a night, and on demand.
      jobs: [
        {
          name: 'search-rebuild',
          every: { kind: 'daily', hour: 3, minute: 30 },
          run: async () => {
            await rebuild();
          },
        },
      ],
      health: [
        {
          name: 'search',
          check: async () => {
            await mongo.db.collection('listing').findOne({}, { projection: { _id: 1 } });
          },
        },
      ],
      async stop() {
        await mongo.close();
      },
    };
  },
};
