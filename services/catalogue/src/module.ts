import {
  ACCESS,
  CATALOGUE_DESK,
  CATALOGUE_FEED,
  CATALOGUE_PAGE,
  PIECE_DESK,
  environment,
  type CatalogueContract,
  type KalakarModule,
} from '@kalakar/contracts';
import { createMongo } from '@kalakar/mongo';
import { mongoSource } from '@kalakar/outbox';
import { collections } from './application/collections.js';
import { listings } from './application/listings.js';
import { catalogueFeed } from './application/feed.js';
import { cataloguePage } from './application/page.js';
import { taxonomy } from './application/taxonomy.js';
import { CatalogueError } from './domain/errors.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { listingLifecycle, makerConsent } from './events/consumers.js';

const OFF: readonly (keyof CatalogueContract)[] = [
  'listCrafts',
  'createCraft',
  'listCategories',
  'createCategory',
  'retireCategory',
  'changeSlug',
  'texts',
  'saveText',
  'publishText',
  'listListings',
  'createListing',
  'publishListing',
  'unpublishListing',
  'listCollections',
  'createCollection',
  'setCollectionListings',
  'publishCollection',
  'unpublishCollection',
  'codes',
];

/**
 * SVC-05 · DM-10, on MongoDB. Without its database it is off, which its health says; in production
 * only on purpose (`CATALOGUE_OFF=true`), as Media is.
 */
export const CATALOGUE: KalakarModule = {
  folder: 'services/catalogue',
  auditActions: AUDIT_ACTIONS,
  async start({ env, contracts, provide }) {
    const uri = env['CATALOGUE_MONGODB_URI']?.trim();
    if (!uri) {
      if (environment(env) === 'production' && env['CATALOGUE_OFF'] !== 'true') {
        throw new CatalogueError('CATALOGUE.NOT_CONFIGURED');
      }
      const unavailable = () => Promise.reject(new CatalogueError('CATALOGUE.NOT_CONFIGURED'));
      provide(
        CATALOGUE_DESK,
        Object.fromEntries(OFF.map((name) => [name, unavailable])) as unknown as CatalogueContract,
      );
      provide(CATALOGUE_PAGE, {
        resolveSlug: () => Promise.resolve(null),
        crafts: () => Promise.resolve([]),
        categories: () => Promise.resolve([]),
        collections: () => Promise.resolve([]),
        listings: () => Promise.resolve([]),
      });
      provide(CATALOGUE_FEED, {
        publishedListing: () => Promise.resolve(null),
        publishedListings: () => Promise.resolve([]),
        publishedListingIdsOfCraft: () => Promise.resolve([]),
      });
      return { health: [{ name: 'catalogue', off: true, check: () => Promise.resolve() }] };
    }
    const mongo = createMongo({ uri, database: 'kalakar_catalogue' });
    const check = async () => {
      const locale = await mongo.db.collection('locale').findOne({}, { projection: { _id: 1 } });
      if (locale === null) throw new CatalogueError('CATALOGUE.SCHEMA_NOT_APPLIED');
    };
    try {
      await check();
    } catch (error) {
      await mongo.close();
      throw error;
    }
    const deps = {
      mongo,
      access: () => contracts.resolve(ACCESS),
      pieces: () => contracts.resolve(PIECE_DESK),
    };
    provide(CATALOGUE_DESK, {
      ...taxonomy(deps),
      ...listings(deps),
      ...collections(deps),
    });
    provide(CATALOGUE_PAGE, cataloguePage(mongo.db));
    provide(CATALOGUE_FEED, catalogueFeed(mongo.db));
    return {
      outboxes: [mongoSource('catalogue', mongo.db)],
      consumers: [listingLifecycle(deps), makerConsent(deps)],
      health: [{ name: 'catalogue', check }],
      async stop() {
        await mongo.close();
      },
    };
  },
};
