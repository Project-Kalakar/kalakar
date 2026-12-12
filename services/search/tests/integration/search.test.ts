import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  CATALOGUE_FEED,
  ContractRegistry,
  SEARCH,
  type CatalogueFeedContract,
  type FeedListing,
  type RunningModule,
  type SearchContract,
} from '@kalakar/contracts';
import {
  CollectionChanged,
  CraftUpdated,
  ListingPublished,
  ListingUnpublished,
  ListingUpdated,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';
import { startMongo, type TestMongo } from '@kalakar/testing';
import { SEARCH_MODULE } from '../../src/index.js';

// Search (task 1.50). Catalogue is played here by a feed held in memory: its own feed is tested
// in Catalogue's suite, and the two together in the host's journey. Every word is a labelled sample
// (decision 0059).
const shelf = new Map<string, FeedListing>();
const reads: string[] = [];
/** Listings a rebuild's paged read has already gone past: published while it runs. */
const pagedPast = new Set<string>();
const feed: CatalogueFeedContract = {
  publishedListing: (listingId) => {
    reads.push(listingId);
    return Promise.resolve(shelf.get(listingId) ?? null);
  },
  publishedListings: (after, limit) =>
    Promise.resolve(
      [...shelf.values()]
        .filter(({ listingId }) => after === null || listingId > after)
        .filter(({ listingId }) => !pagedPast.has(listingId))
        .sort((a, b) => (a.listingId < b.listingId ? -1 : 1))
        .slice(0, limit),
    ),
  publishedListingIdsOfCraft: (craftId) =>
    Promise.resolve(
      [...shelf.values()].filter((l) => l.craftId === craftId).map(({ listingId }) => listingId),
    ),
};

let mongo: TestMongo | undefined;
let root: ServiceMongo | undefined;
let running: RunningModule | undefined;
let finder: SearchContract;

beforeAll(async () => {
  mongo = await startMongo([]);
  root = createMongo({ uri: mongo.rootUri, database: 'kalakar_search' });
  const contracts = new ContractRegistry();
  contracts.bind(CATALOGUE_FEED, feed);
  running = await SEARCH_MODULE.start({
    env: { SEARCH_MONGODB_URI: mongo.rootUri },
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  finder = contracts.resolve(SEARCH);
}, 300_000);

afterAll(async () => {
  await running?.stop?.();
  await root?.close();
  await mongo?.stop();
});

const projected = () => {
  if (root === undefined) throw new Error('Expected the database');
  return root.db.collection<Record<string, unknown> & { _id: string }>('listing');
};
const consumer = (): Consumer => {
  const found = running?.consumers?.find(({ group }) => group === 'search.listings');
  if (found === undefined) throw new Error('no consumer search.listings');
  return found;
};
const rebuild = async () => {
  const job = running?.jobs?.find(({ name }) => name === 'search-rebuild');
  if (job === undefined) throw new Error('no job search-rebuild');
  await job.run();
};

const context = {
  actor: toDisplayId('user', newId('user')),
  correlationId: toDisplayId('req', newId('req')),
  isSynthetic: true,
};
const delivered = (draft: EnvelopeDraft): Envelope => ({
  ...draft,
  recorded_at: rfc3339(new Date()),
});
const slugOf = () => `sample-${newUuidV7().slice(-12)}`;

/** A published listing as Catalogue would give it, put on the shelf. */
function shelved(
  words: { title: string; description?: string; hindi?: string },
  over: Partial<FeedListing> = {},
): FeedListing {
  const listing: FeedListing = {
    listingId: newId('listing'),
    kind: 'unique',
    pieceId: newId('piece'),
    craftId: newId('craft'),
    categoryId: newUuidV7(),
    artisanId: newId('artisan'),
    slug: slugOf(),
    text: {
      en_IN: { title: words.title, description: words.description ?? null },
      hi_IN: words.hindi === undefined ? null : { title: words.hindi, description: null },
    },
    craftNames: ['Sample craft (placeholder)'],
    publishedAt: new Date('2026-12-01T10:00:00.000Z'),
    version: 2,
    isSynthetic: true,
    ...over,
  };
  shelf.set(listing.listingId, listing);
  return listing;
}

const listingFields = (listing: FeedListing) => ({
  listing_kind: listing.kind,
  piece_ref: toDisplayId('piece', (listing.pieceId ?? newId('piece')) as Id<'piece'>),
  sibling_set_ref: null,
  craft_ref: toDisplayId('craft', listing.craftId as Id<'craft'>),
  category_id: listing.categoryId,
  slug: listing.slug,
});
const aggregate = (listing: FeedListing) => ({
  aggregateId: toDisplayId('listing', listing.listingId as Id<'listing'>),
  context,
});
const cue = {
  published: (listing: FeedListing) =>
    delivered(ListingPublished.create({ ...aggregate(listing), payload: listingFields(listing) })),
  updated: (listing: FeedListing) =>
    delivered(
      ListingUpdated.create({
        ...aggregate(listing),
        payload: { ...listingFields(listing), review_reason_code: null },
      }),
    ),
  unpublished: (listing: FeedListing) =>
    delivered(
      ListingUnpublished.create({
        ...aggregate(listing),
        payload: { ...listingFields(listing), reason_code: 'LISTING.SYN_WITHDRAWN' },
      }),
    ),
  craft: (craftId: string) =>
    delivered(
      CraftUpdated.create({
        aggregateId: toDisplayId('craft', craftId as Id<'craft'>),
        context,
        payload: { slug: slugOf(), root_name: 'Sample craft (placeholder)' },
      }),
    ),
};
const hear = async (...envelopes: Envelope[]) => {
  for (const envelope of envelopes) expect(await consumer().handle(envelope)).toBe('handled');
};
const found = async (query: string, includeSynthetic = true) =>
  (await finder.searchListings(query, { limit: 20, includeSynthetic })).map(
    ({ listing }) => listing,
  );
const refOf = (listing: FeedListing) => toDisplayId('listing', listing.listingId as Id<'listing'>);

describe('the projection (1.50, DM-15 §12)', () => {
  it('hears the catalogue topic’s listing and craft events, and nothing else', () => {
    expect(consumer()).toMatchObject({
      group: 'search.listings',
      topic: 'kalakar.demand.catalogue.v1',
    });
    expect([...consumer().eventTypes].sort()).toEqual([
      'CraftUpdated',
      'ListingPublished',
      'ListingUnpublished',
      'ListingUpdated',
    ]);
  });

  it('holds a published listing as DM-15’s template has it, re-read from Catalogue', async () => {
    const listing = shelved({
      title: 'Sample shawl Quillomet (placeholder)',
      description: 'Sample description of a woven Pelsiret (placeholder).',
      hindi: 'नमूना शॉल (प्लेसहोल्डर)',
    });
    expect(await found('Quillomet')).toEqual([]);
    reads.length = 0;
    await hear(cue.published(listing));
    expect(reads).toEqual([listing.listingId]);
    expect(await projected().findOne({ _id: listing.listingId })).toEqual({
      _id: listing.listingId,
      listing_kind: 'unique',
      piece_id: listing.pieceId,
      craft_id: listing.craftId,
      category_id: listing.categoryId,
      artisan_id: listing.artisanId,
      slug: listing.slug,
      text: {
        en_IN: {
          title: 'Sample shawl Quillomet (placeholder)',
          description: 'Sample description of a woven Pelsiret (placeholder).',
        },
        hi_IN: { title: 'नमूना शॉल (प्लेसहोल्डर)', description: null },
      },
      craft_names: ['Sample craft (placeholder)'],
      published_at: new Date('2026-12-01T10:00:00.000Z'),
      source_version: 2,
      is_synthetic: true,
      config_release: 'seed-text-1',
    });
  });

  it('refuses a document with a field the template lacks, such as a price', async () => {
    const document = {
      _id: newUuidV7(),
      listing_kind: 'unique',
      piece_id: null,
      craft_id: newUuidV7(),
      category_id: newUuidV7(),
      artisan_id: newUuidV7(),
      slug: slugOf(),
      text: { en_IN: null, hi_IN: null },
      craft_names: [],
      published_at: new Date(),
      source_version: 1,
      is_synthetic: true,
      config_release: 'seed-text-1',
    };
    await expect(projected().insertOne({ ...document, price_minor: 250000 })).rejects.toMatchObject(
      { code: 121 },
    );
    await expect(
      projected().insertOne({
        ...document,
        text: { en_IN: { title: 'Sample', description: null, price: 1 }, hi_IN: null },
      }),
    ).rejects.toMatchObject({ code: 121 });
    await projected().insertOne(document);
    await projected().deleteOne({ _id: document._id });
  });

  it('is made again the same way when the module starts again', async () => {
    if (mongo === undefined) throw new Error('Expected the database');
    const again = await SEARCH_MODULE.start({
      env: { SEARCH_MONGODB_URI: mongo.rootUri },
      contracts: new ContractRegistry(),
      provide: () => undefined,
    });
    await again.stop?.();
    const indexes = await projected().indexes();
    expect(indexes.map(({ name }) => name).sort()).toEqual(['_id_', 'listing_words']);
    const words = indexes.find(({ name }) => name === 'listing_words');
    expect(words).toMatchObject({
      default_language: 'none',
      weights: {
        'text.en_IN.title': 10,
        'text.hi_IN.title': 10,
        craft_names: 5,
        'text.en_IN.description': 1,
        'text.hi_IN.description': 1,
      },
    });
  });
});

describe('finding a listing (1.50)', () => {
  it('finds by title, description, Hindi title and craft name; the title first', async () => {
    const titled = shelved({ title: 'Sample bowl Morvella (placeholder)' });
    const described = shelved(
      {
        title: 'Sample plate (placeholder)',
        description: 'A sample made in the Morvella manner (placeholder).',
        hindi: 'नमूना थाली कुम्हारी',
      },
      { craftNames: ['Sample craft Brevantis (placeholder)'] },
    );
    await hear(cue.published(described), cue.published(titled));
    expect(await found('morvella')).toEqual([refOf(titled), refOf(described)]);
    expect(await found('Brevantis')).toEqual([refOf(described)]);
    expect(await found('कुम्हारी')).toEqual([refOf(described)]);
    expect(await found('   ')).toEqual([]);
    const [hit] = await finder.searchListings('Morvella', { limit: 5, includeSynthetic: true });
    expect(hit).toEqual({
      listing: refOf(titled),
      slug: titled.slug,
      title: 'Sample bowl Morvella (placeholder)',
      craft: toDisplayId('craft', titled.craftId as Id<'craft'>),
      category: titled.categoryId,
      score: expect.any(Number),
    });
    expect(hit?.score).toBeGreaterThan(0);
  });

  it('weighs a craft’s name above a description', async () => {
    const byCraft = shelved(
      { title: 'Sample cup (placeholder)' },
      { craftNames: ['Sample craft Ostrelk (placeholder)'] },
    );
    const byWords = shelved({
      title: 'Sample tray (placeholder)',
      description: 'Sample words: Ostrelk (placeholder).',
    });
    await hear(cue.published(byWords), cue.published(byCraft));
    expect(await found('Ostrelk')).toEqual([refOf(byCraft), refOf(byWords)]);
  });

  it('shows a Hindi title when a listing has no English one', async () => {
    const hindi = shelved({ title: 'unused' });
    shelf.set(hindi.listingId, {
      ...hindi,
      text: { en_IN: null, hi_IN: { title: 'नमूना कटोरा गुलवंत', description: null } },
    });
    await hear(cue.published(hindi));
    expect(
      (await finder.searchListings('गुलवंत', { limit: 5, includeSynthetic: true }))[0]?.title,
    ).toBe('नमूना कटोरा गुलवंत');
  });

  it('keeps test accounts’ listings out of a buyer’s search', async () => {
    const sample = shelved({ title: 'Sample jar Daskorin (placeholder)' });
    const shown = shelved(
      { title: 'Sample jar Daskorin, real account (placeholder)' },
      { isSynthetic: false },
    );
    await hear(cue.published(sample), cue.published(shown));
    expect((await found('Daskorin', true)).sort()).toEqual([refOf(sample), refOf(shown)].sort());
    expect(await found('Daskorin', false)).toEqual([refOf(shown)]);
  });

  it('gives at most the limit asked, and never more than fifty', async () => {
    const many = Array.from({ length: 52 }, (_, n) =>
      shelved({ title: `Sample piece Tellumar ${String(n)} (placeholder)` }),
    );
    await hear(...many.map(cue.published));
    const search = (limit: number) =>
      finder.searchListings('Tellumar', { limit, includeSynthetic: true });
    expect(await search(2)).toHaveLength(2);
    expect(await search(0)).toEqual([]);
    expect(await search(1.5)).toEqual([]);
    expect(await search(1000)).toHaveLength(50);
  });
});

describe('keeping up with Catalogue (1.50)', () => {
  it('re-reads on every cue, so the order events arrive in never matters', async () => {
    const listing = shelved({ title: 'Sample cloth Ambrelix (placeholder)' });
    const first = cue.published(listing);
    const renamed: FeedListing = {
      ...listing,
      version: 3,
      text: {
        en_IN: { title: 'Sample cloth Corvanth (placeholder)', description: null },
        hi_IN: null,
      },
    };
    shelf.set(listing.listingId, renamed);
    // The later event arrives first; the earlier one, arriving after, finds the same listing.
    await hear(cue.updated(renamed), first);
    expect(await found('Corvanth')).toEqual([refOf(listing)]);
    expect(await found('Ambrelix')).toEqual([]);
  });

  it('follows a craft’s names to every listing under it', async () => {
    const craftId = newId('craft');
    const one = shelved({ title: 'Sample mat (placeholder)' }, { craftId });
    const two = shelved({ title: 'Sample rug (placeholder)' }, { craftId });
    const elsewhere = shelved({ title: 'Sample rug, elsewhere (placeholder)' });
    await hear(cue.published(one), cue.published(two), cue.published(elsewhere));
    for (const listing of [one, two]) {
      shelf.set(listing.listingId, {
        ...listing,
        craftNames: ['Sample craft (placeholder)', 'नमूना शिल्प झिलमिल'],
      });
    }
    reads.length = 0;
    await hear(cue.craft(craftId));
    expect(reads.sort()).toEqual([one.listingId, two.listingId].sort());
    expect((await found('झिलमिल')).sort()).toEqual([refOf(one), refOf(two)].sort());
  });

  it('removes a listing no longer published', async () => {
    const listing = shelved({ title: 'Sample basket Feldraq (placeholder)' });
    await hear(cue.published(listing));
    expect(await found('Feldraq')).toEqual([refOf(listing)]);
    shelf.delete(listing.listingId);
    await hear(cue.unpublished(listing));
    expect(await found('Feldraq')).toEqual([]);
    expect(await projected().findOne({ _id: listing.listingId })).toBeNull();
    // A late cue for it finds nothing to write.
    await hear(cue.updated(listing));
    expect(await projected().findOne({ _id: listing.listingId })).toBeNull();
  });

  it('never goes back to an older version of a listing', async () => {
    const listing = shelved({ title: 'Sample mat Hollewin (placeholder)' }, { version: 7 });
    await hear(cue.published(listing));
    shelf.set(listing.listingId, {
      ...listing,
      version: 6,
      text: { en_IN: { title: 'Sample mat, older (placeholder)', description: null }, hi_IN: null },
    });
    await hear(cue.updated(listing));
    expect(await projected().findOne({ _id: listing.listingId })).toMatchObject({
      source_version: 7,
      text: { en_IN: { title: 'Sample mat Hollewin (placeholder)' } },
    });
    shelf.set(listing.listingId, { ...listing, version: 7, slug: 'sample-same-version' });
    await hear(cue.updated(listing));
    expect(await projected().findOne({ _id: listing.listingId })).toMatchObject({
      slug: 'sample-same-version',
    });
  });

  it('ignores an event about a collection', async () => {
    const before = await projected().countDocuments();
    reads.length = 0;
    const draft = CollectionChanged.create({
      aggregateId: toDisplayId('coll', newId('coll')),
      context,
      payload: { status: 'published', slug: slugOf(), listing_refs: [] },
    });
    expect(await consumer().handle(delivered(draft))).toBe('handled');
    expect(reads).toEqual([]);
    expect(await projected().countDocuments()).toBe(before);
  });
});

describe('rebuilt from Catalogue (1.50, DM-15 §12)', () => {
  it('brings back what is missing, removes what is not published, and pages past 200', async () => {
    const extra = Array.from({ length: 205 }, (_, n) =>
      shelved({ title: `Sample cup Grethmor ${String(n)} (placeholder)` }),
    );
    const missing = extra[17];
    if (missing === undefined) throw new Error('Expected a listing');
    const stray = newUuidV7();
    await projected().insertOne({
      _id: stray,
      listing_kind: 'unique',
      piece_id: null,
      craft_id: newUuidV7(),
      category_id: newUuidV7(),
      artisan_id: newUuidV7(),
      slug: slugOf(),
      text: {
        en_IN: { title: 'Sample stray Grethmor (placeholder)', description: null },
        hi_IN: null,
      },
      craft_names: [],
      published_at: new Date(),
      source_version: 1,
      is_synthetic: true,
      config_release: 'seed-text-1',
    });
    await rebuild();
    expect(await projected().countDocuments()).toBe(shelf.size);
    expect(await projected().findOne({ _id: stray })).toBeNull();
    expect(await projected().findOne({ _id: missing.listingId })).toMatchObject({
      slug: missing.slug,
    });
    await rebuild();
    expect(await projected().countDocuments()).toBe(shelf.size);
  });

  it('keeps a listing published while it runs, which its pages had already gone past', async () => {
    const late = shelved({ title: 'Sample jug Velloran (placeholder)' });
    await hear(cue.published(late));
    pagedPast.add(late.listingId);
    try {
      await rebuild();
    } finally {
      pagedPast.clear();
    }
    expect(await found('Velloran')).toEqual([refOf(late)]);
  });

  it('runs once a night', () => {
    expect(running?.jobs?.find(({ name }) => name === 'search-rebuild')?.every).toEqual({
      kind: 'daily',
      hour: 3,
      minute: 30,
    });
  });
});

describe('when Search is off', () => {
  it('finds nothing and says so; production refuses to start without being told', async () => {
    const contracts = new ContractRegistry();
    const off = await SEARCH_MODULE.start({
      env: { KALAKAR_ENV: 'development' },
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    expect(off.health).toEqual([expect.objectContaining({ name: 'search', off: true })]);
    expect(off.consumers ?? []).toEqual([]);
    expect(
      await contracts
        .resolve(SEARCH)
        .searchListings('Sample', { limit: 5, includeSynthetic: true }),
    ).toEqual([]);
    await expect(
      SEARCH_MODULE.start({ env: {}, contracts: new ContractRegistry(), provide: () => undefined }),
    ).rejects.toThrow('SEARCH.NOT_CONFIGURED');
    const told = await SEARCH_MODULE.start({
      env: { SEARCH_OFF: 'true' },
      contracts: new ContractRegistry(),
      provide: () => undefined,
    });
    expect(told.health?.[0]).toMatchObject({ off: true });
  });
});
