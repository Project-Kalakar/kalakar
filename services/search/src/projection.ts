import type { CatalogueFeedContract, FeedListing, SearchContract } from '@kalakar/contracts';
import {
  CATALOGUE_TOPIC,
  CraftUpdated,
  ListingPublished,
  ListingUnpublished,
  ListingUpdated,
} from '@kalakar/events';
import { parseDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { MongoServerError, type Db } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';

/** Which analysis built a document (DM-15 §12): the seed's MongoDB text index, release 1. */
export const CONFIG_RELEASE = 'seed-text-1';
const DUPLICATE_KEY = 11000;
const PAGE = 200;

/** DM-15 §12's listing template, as a MongoDB document: a projection, and nothing else. */
interface ListingProjection {
  _id: string;
  listing_kind: 'unique' | 'sibling_set';
  piece_id: string | null;
  craft_id: string;
  category_id: string;
  artisan_id: string;
  slug: string;
  text: {
    en_IN: { title: string; description: string | null } | null;
    hi_IN: { title: string; description: string | null } | null;
  };
  craft_names: string[];
  published_at: Date;
  source_version: number;
  is_synthetic: boolean;
  config_release: string;
}

const nullableText = {
  bsonType: ['object', 'null'],
  additionalProperties: false,
  required: ['title', 'description'],
  properties: { title: { bsonType: 'string' }, description: { bsonType: ['string', 'null'] } },
};

/**
 * Makes the projection's one collection and its text index if they are not there. Closed at every
 * level, as DM-15's template is strict: no field could hold a price, a count or a person. Running it
 * again changes nothing.
 */
export async function ensureProjection(db: Db): Promise<void> {
  const existing = await db.listCollections({ name: 'listing' }).toArray();
  if (existing.length === 0) {
    await db.createCollection('listing', {
      validationLevel: 'strict',
      validationAction: 'error',
      validator: {
        $jsonSchema: {
          bsonType: 'object',
          additionalProperties: false,
          required: [
            '_id',
            'listing_kind',
            'piece_id',
            'craft_id',
            'category_id',
            'artisan_id',
            'slug',
            'text',
            'craft_names',
            'published_at',
            'source_version',
            'is_synthetic',
            'config_release',
          ],
          properties: {
            _id: { bsonType: 'string' },
            listing_kind: { enum: ['unique', 'sibling_set'] },
            piece_id: { bsonType: ['string', 'null'] },
            craft_id: { bsonType: 'string' },
            category_id: { bsonType: 'string' },
            artisan_id: { bsonType: 'string' },
            slug: { bsonType: 'string' },
            text: {
              bsonType: 'object',
              additionalProperties: false,
              required: ['en_IN', 'hi_IN'],
              properties: { en_IN: nullableText, hi_IN: nullableText },
            },
            craft_names: { bsonType: 'array', items: { bsonType: 'string' } },
            published_at: { bsonType: 'date' },
            source_version: { bsonType: 'int' },
            is_synthetic: { bsonType: 'bool' },
            config_release: { bsonType: 'string' },
          },
        },
      },
    });
  }
  // One text index: a title weighs most, then the craft's names, then the description. No
  // language: Hindi and English share it, and English stemming would mangle a craft's name.
  await db.collection('listing').createIndex(
    {
      'text.en_IN.title': 'text',
      'text.hi_IN.title': 'text',
      craft_names: 'text',
      'text.en_IN.description': 'text',
      'text.hi_IN.description': 'text',
    },
    {
      name: 'listing_words',
      default_language: 'none',
      weights: {
        'text.en_IN.title': 10,
        'text.hi_IN.title': 10,
        craft_names: 5,
        'text.en_IN.description': 1,
        'text.hi_IN.description': 1,
      },
    },
    undefined,
  );
}

function documentOf(feed: FeedListing): ListingProjection {
  return {
    _id: feed.listingId,
    listing_kind: feed.kind,
    piece_id: feed.pieceId,
    craft_id: feed.craftId,
    category_id: feed.categoryId,
    artisan_id: feed.artisanId,
    slug: feed.slug,
    text: { en_IN: feed.text.en_IN, hi_IN: feed.text.hi_IN },
    craft_names: [...feed.craftNames],
    published_at: feed.publishedAt,
    source_version: feed.version,
    is_synthetic: feed.isSynthetic,
    config_release: CONFIG_RELEASE,
  };
}

/** The projection of one listing, from what Catalogue holds now: written, or removed. */
export function projection(db: Db, feed: () => CatalogueFeedContract) {
  const listings = db.collection<ListingProjection>('listing');

  const refresh = async (listingId: string): Promise<void> => {
    const current = await feed().publishedListing(listingId);
    if (current === null) {
      await listings.deleteOne({ _id: listingId });
      return;
    }
    try {
      // Never older than what is held: a slower re-read of an earlier version changes nothing.
      await listings.replaceOne(
        { _id: listingId, source_version: { $lte: current.version } },
        documentOf(current),
        { upsert: true },
      );
    } catch (error) {
      if (!(error instanceof MongoServerError && error.code === DUPLICATE_KEY)) throw error;
    }
  };

  /**
   * DM-15 §12: rebuilt from its owner at any time; what is no longer published goes. A listing the
   * pages did not hold is asked about once more before it goes, since it may have been published
   * after the pages went past it.
   */
  const rebuild = async (): Promise<number> => {
    const seen = new Set<string>();
    for (let after: string | null = null; ;) {
      const page: readonly FeedListing[] = await feed().publishedListings(after, PAGE);
      for (const listing of page) {
        seen.add(listing.listingId);
        await listings.replaceOne({ _id: listing.listingId }, documentOf(listing), {
          upsert: true,
        });
      }
      const last = page.at(-1);
      if (page.length < PAGE || last === undefined) break;
      after = last.listingId;
    }
    const unseen = await listings
      .find({ _id: { $nin: [...seen] } })
      .project<{ _id: string }>({ _id: 1 })
      .toArray();
    for (const { _id } of unseen) await refresh(_id);
    return seen.size;
  };

  /** Search hears the catalogue topic and re-reads the listing, so order never matters. */
  const consumer: Consumer = {
    group: 'search.listings',
    topic: CATALOGUE_TOPIC,
    eventTypes: [
      ListingPublished.eventType,
      ListingUpdated.eventType,
      ListingUnpublished.eventType,
      CraftUpdated.eventType,
    ],
    async handle(envelope) {
      const { prefix, id } = parseDisplayId(envelope.aggregate_id);
      if (prefix === 'craft') {
        for (const listingId of await feed().publishedListingIdsOfCraft(id)) {
          await refresh(listingId);
        }
      } else if (prefix === 'listing') {
        await refresh(id);
      }
      return 'handled';
    },
  };

  const search: SearchContract = {
    async searchListings(query, { limit, includeSynthetic }) {
      const words = query.trim().slice(0, 200);
      if (words === '' || !Number.isInteger(limit) || limit < 1) return [];
      const found = await listings
        .find(
          { $text: { $search: words }, ...(includeSynthetic ? {} : { is_synthetic: false }) },
          { projection: { score: { $meta: 'textScore' } } },
        )
        .sort({ score: { $meta: 'textScore' } })
        .limit(Math.min(limit, 50))
        .toArray();
      return found.map((hit) => ({
        listing: toDisplayId('listing', hit._id as Id<'listing'>),
        slug: hit.slug,
        title: hit.text.en_IN?.title ?? hit.text.hi_IN?.title ?? '',
        craft: toDisplayId('craft', hit.craft_id as Id<'craft'>),
        category: hit.category_id,
        score: (hit as unknown as { score: number }).score,
      }));
    },
  };

  return { refresh, rebuild, consumer, search };
}
