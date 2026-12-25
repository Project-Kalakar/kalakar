import { byteWindow } from '../../src/byte-window.js';
import { describe, expect, it } from '@jest/globals';
import {
  CATALOGUE_PAGE,
  ContractRegistry,
  type ArtisanPageContract,
  type BffRequest,
  type CataloguePageContract,
  type MediaPageContract,
  type PiecePageContract,
  type ProvenancePage,
  type ProvenancePageContract,
  type PublicArtisan,
  type PublicCollection,
  type PublicListing,
  type PublicPicture,
  type PublicPiece,
  type PublicView,
  type PublicVideo,
  type SearchContract,
} from '@kalakar/contracts';
import type { BuyerCard, BuyerListingPage, BuyerPiecePage } from '@kalakar/contracts/buyer';
import { fromDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { Sources } from '../../src/compose.js';
import { BFF_BUYER } from '../../src/module.js';
import { buyerBff } from '../../src/routes.js';
import { textOf } from '../../src/text.js';

// Every name, word and price here is a labelled sample (decision 0059).
const ref = <P extends 'craft' | 'listing' | 'piece' | 'artisan' | 'asset' | 'coll'>(prefix: P) =>
  toDisplayId(prefix, newId(prefix));

const craft = ref('craft');
const otherCraft = ref('craft');
const category = newUuidV7();
const shownMaker = ref('artisan');
const hiddenMaker = ref('artisan');
const portrait = ref('asset');

interface World {
  listings: PublicListing[];
  pieces: PublicPiece[];
  pictures: PublicPicture[];
  views: PublicView[];
  collections?: PublicCollection[];
}

function listingOf(world: World, over: Partial<PublicListing>, piece: Partial<PublicPiece> = {}) {
  const pieceRef = ref('piece');
  const listing: PublicListing = {
    listing: ref('listing'),
    slug: `sample-${String(world.listings.length)}`,
    piece: pieceRef,
    craft,
    category,
    artisan: shownMaker,
    title: `Sample piece ${String(world.listings.length)} (placeholder)`,
    descriptionMd: 'First paragraph.\n\n- one point\n- another <b>point</b>',
    publishedAt: new Date(Date.UTC(2026, 11, 1 + world.listings.length)),
    isSynthetic: true,
    ...over,
  };
  const asset = ref('asset');
  world.listings.push(listing);
  world.pieces.push({
    piece: pieceRef,
    availability: 'available',
    soldAt: null,
    heldAt: 'hub',
    shopPriceMinor: '1480000',
    verificationRef: 'CQ31REXGRJ15',
    primaryAsset: asset,
    dimensionsMm: { length: 182, width: 120, height: 64 },
    weightG: 640,
    isSynthetic: true,
    ...piece,
  });
  world.pictures.push({
    asset,
    usage: 'piece_primary',
    subjectId: fromDisplayId('piece', pieceRef),
    variants: [{ profile: 'card', format: 'webp', width: 800, height: 1000 }],
    publishedAt: new Date(),
    isSynthetic: true,
  });
  return listing;
}

const makers: PublicArtisan[] = [
  {
    artisan: shownMaker,
    maker: {
      kind: 'shown',
      displayName: 'Sample Maker',
      village: 'Sample village',
      story: 'A story.',
    },
    crafts: [craft],
    isSynthetic: true,
  },
  { artisan: hiddenMaker, maker: { kind: 'not_shown' }, crafts: [craft], isSynthetic: true },
];

const page = (piece: string, over: Partial<ProvenancePage> = {}): ProvenancePage => ({
  verificationRef: 'CQ31REXGRJ15',
  piece,
  craft,
  clusterId: newUuidV7(),
  maker: { kind: 'shown', displayName: 'Sample Maker', village: 'Sample village', story: null },
  gi: [],
  intakeAt: null,
  qualityCheck: null,
  dispatchedAt: null,
  making: [],
  history: [{ type: 'MakingRecorded', occurredAt: new Date('2026-08-14T00:00:00Z') }],
  ...over,
});

function bff(
  world: World,
  extra: {
    videos?: NonNullable<MediaPageContract['videos']>;
    synthetic?: boolean;
    provenance?: Partial<ProvenancePageContract>;
    search?: SearchContract;
  } = {},
) {
  const view = { includeSynthetic: extra.synthetic ?? true };
  const catalogue: CataloguePageContract = {
    resolveSlug: (namespace, slug) => {
      if (slug === 'old-name') {
        return Promise.resolve({
          namespace,
          subject: craft,
          slug,
          currentSlug: 'new-name',
          redirect: true,
        });
      }
      if (namespace === 'craft' && slug === 'sample-craft') {
        return Promise.resolve({
          namespace,
          subject: craft,
          slug,
          currentSlug: slug,
          redirect: false,
        });
      }
      const collection = world.collections?.find((c) => c.slug === slug);
      if (namespace === 'collection' && collection !== undefined) {
        return Promise.resolve({
          namespace,
          subject: collection.collection,
          slug,
          currentSlug: slug,
          redirect: false,
        });
      }
      if (namespace === 'category' && slug === 'sample-category') {
        return Promise.resolve({
          namespace,
          subject: category,
          slug,
          currentSlug: slug,
          redirect: false,
        });
      }
      const listing = world.listings.find((l) => l.slug === slug);
      if (namespace === 'listing' && listing !== undefined) {
        return Promise.resolve({
          namespace,
          subject: listing.listing,
          slug,
          currentSlug: slug,
          redirect: false,
        });
      }
      return Promise.resolve(null);
    },
    crafts: (v) => {
      world.views.push(v);
      return Promise.resolve([
        {
          craft,
          slug: 'sample-craft',
          name: 'Sample craft',
          summary: 'A summary.',
          historyMd: null,
          techniqueMd: '1. Cast\n2. Inlay',
          identificationMd: '- Black all the way through',
          giContextMd: null,
          careMd: '- Wipe dry',
          isSynthetic: true,
        },
        {
          craft: otherCraft,
          slug: 'other-craft',
          name: 'Other craft',
          summary: null,
          historyMd: null,
          techniqueMd: null,
          identificationMd: null,
          giContextMd: null,
          careMd: null,
          isSynthetic: true,
        },
      ]);
    },
    categories: () =>
      Promise.resolve([{ category, slug: 'sample-category', name: 'Sample category' }]),
    collections: () => Promise.resolve(world.collections ?? []),
    listings: (query, v) => {
      world.views.push(v);
      return Promise.resolve(
        world.listings
          .filter(
            (l) =>
              (query.craft === undefined || l.craft === query.craft) &&
              (query.category === undefined || l.category === query.category) &&
              (query.artisan === undefined || l.artisan === query.artisan) &&
              (query.piece === undefined || l.piece === query.piece) &&
              (query.listings === undefined || query.listings.includes(l.listing)),
          )
          .sort((a, b) => b.publishedAt.getTime() - a.publishedAt.getTime())
          .slice(0, query.limit ?? 500),
      );
    },
  };
  const pieces: PiecePageContract = {
    pieces: (refs) => Promise.resolve(world.pieces.filter((p) => refs.includes(p.piece))),
  };
  const artisans: ArtisanPageContract = {
    makers: (refs) => Promise.resolve(makers.filter((m) => refs.includes(m.artisan))),
  };
  const media: MediaPageContract = {
    ...(extra.videos && { videos: extra.videos }),
    pictures: (query) =>
      Promise.resolve(
        [
          ...world.pictures,
          {
            asset: portrait,
            usage: 'artisan_portrait' as const,
            subjectId: fromDisplayId('artisan', shownMaker),
            variants: [{ profile: 'card', format: 'webp', width: 800, height: 1000 }],
            publishedAt: new Date(),
            isSynthetic: true,
          },
          {
            asset: ref('asset'),
            usage: 'artisan_portrait' as const,
            subjectId: fromDisplayId('artisan', hiddenMaker),
            variants: [{ profile: 'card', format: 'webp', width: 800, height: 1000 }],
            publishedAt: new Date(),
            isSynthetic: true,
          },
        ].filter((p) => query.subjectIds.includes(p.subjectId) && query.usages.includes(p.usage)),
      ),
    picture: (asset, profile) =>
      Promise.resolve(
        asset === portrait && profile === 'card'
          ? { contentType: 'image/webp', bytes: new Uint8Array([1, 2, 3]) }
          : null,
      ),
  };
  const provenance: ProvenancePageContract = {
    verify: () => Promise.resolve(null),
    wellFormed: () => true,
    registrationsOfCraft: () => Promise.resolve([]),
    ...extra.provenance,
  };
  const search: SearchContract = extra.search ?? { searchListings: () => Promise.resolve([]) };
  const sources: Sources = {
    confidence: () => ({ read: () => Promise.resolve('moderate' as const) }),
    catalogue: () => catalogue,
    pieces: () => pieces,
    artisans: () => artisans,
    media: () => media,
    provenance: () => provenance,
    search: () => search,
  };
  return buyerBff(sources, view);
}

const get = (path: string, query: Record<string, string> = {}): BffRequest => ({
  method: 'GET',
  path,
  query,
  body: undefined,
  caller: null,
  correlationId: toDisplayId('req', newId('req')),
});

const world = (): World => ({ listings: [], pieces: [], pictures: [], views: [] });

describe('the buyer BFF (1.52)', () => {
  it('is public for reading and refuses every write', async () => {
    const api = bff(world());
    expect(api.name).toBe('buyer');
    expect(api.isPublic('GET', '/home')).toBe(true);
    expect(api.isPublic('POST', '/home')).toBe(false);
    expect((await api.handle({ ...get('/home'), method: 'POST' })).status).toBe(405);
    expect((await api.handle(get('/nothing'))).status).toBe(404);
    expect((await api.handle(get('/craft', { slug: 'Not A Slug' }))).status).toBe(400);
  });

  it('shows a card with whole rupees, its maker, and sold pieces last', async () => {
    const w = world();
    const sold = listingOf(
      w,
      {},
      { availability: 'sold', soldAt: new Date('2026-12-05T00:00:00Z') },
    );
    const hidden = listingOf(w, { artisan: hiddenMaker });
    const shown = listingOf(w, {});
    const { body } = await bff(w).handle(get('/category', { slug: 'sample-category' }));
    const cards = (body as BuyerListingPage).pieces;
    expect(cards.map(({ listing }) => listing)).toEqual([
      shown.listing,
      hidden.listing,
      sold.listing,
    ]);
    expect(cards[0]).toMatchObject({
      priceRupees: 14800,
      maker: { artisan: shownMaker, name: 'Sample Maker', village: 'Sample village' },
      craft: { name: 'Sample craft', slug: 'sample-craft' },
      availability: 'available',
      isSample: true,
    });
    // A maker not shown has no name, no village: "Maker not shown".
    expect(cards[1]?.maker).toBeNull();
    expect(cards[2]).toMatchObject({ availability: 'sold', soldAt: '2026-12-05T00:00:00.000Z' });
  });

  it('leaves out a listing whose piece a buyer may not see', async () => {
    const w = world();
    const gone = listingOf(w, {});
    w.pieces = w.pieces.filter(({ piece }) => piece !== gone.piece);
    const { body } = await bff(w).handle(get('/category', { slug: 'sample-category' }));
    expect((body as BuyerListingPage).pieces).toEqual([]);
  });

  it('answers an old address with where the page lives now, and an unknown one with 404', async () => {
    const api = bff(world());
    expect(await api.handle(get('/craft', { slug: 'old-name' }))).toEqual({
      status: 200,
      body: { moved: 'new-name' },
    });
    expect((await api.handle(get('/craft', { slug: 'never-issued' }))).status).toBe(404);
    expect((await api.handle(get('/piece', { slug: 'never-issued' }))).status).toBe(404);
  });

  it('gives a craft page its lists from Markdown, its pieces and its shown makers only', async () => {
    const w = world();
    listingOf(w, {});
    listingOf(w, { artisan: hiddenMaker });
    const { body } = await bff(w).handle(get('/craft', { slug: 'sample-craft' }));
    expect(body).toMatchObject({
      name: 'Sample craft',
      technique: { paragraphs: [], items: ['Cast', 'Inlay'] },
      genuine: { items: ['Black all the way through'] },
      care: { items: ['Wipe dry'] },
      history: { paragraphs: [], items: [] },
      makers: [{ artisan: shownMaker, portrait: { asset: portrait } }],
    });
  });

  it('shows a piece with its maker, description, size and the other pieces of maker and craft', async () => {
    const w = world();
    const main = listingOf(w, {});
    const sibling = listingOf(w, {});
    const { body } = await bff(w, {
      provenance: { verify: () => Promise.resolve(page(main.piece ?? '')) },
    }).handle(get('/piece', { slug: main.slug }));
    const piece = body as BuyerPiecePage;
    expect(piece).toMatchObject({
      availabilityConfidence: 'moderate',
      card: { listing: main.listing, priceRupees: 14800 },
      description: {
        paragraphs: ['First paragraph.'],
        items: ['one point', 'another <b>point</b>'],
      },
      category: { name: 'Sample category', slug: 'sample-category' },
      sizeMm: { length: 182, width: 120, height: 64 },
      weightG: 640,
      heldAt: 'hub',
      verificationRef: 'CQ31REXGRJ15',
      maker: { name: 'Sample Maker', story: { paragraphs: ['A story.'] } },
      care: { items: ['Wipe dry'] },
      timeline: [{ kind: 'wip', occurredAt: '2026-08-14T00:00:00.000Z', pictures: [] }],
    });
    expect(piece.byMaker.map(({ listing }) => listing)).toEqual([sibling.listing]);
    expect(piece.pictures).toHaveLength(1);
  });

  it('keeps a hidden maker hidden on a piece and on their profile: no name, story or portrait', async () => {
    const w = world();
    const listing = listingOf(w, { artisan: hiddenMaker });
    const api = bff(w);
    const piece = (await api.handle(get('/piece', { slug: listing.slug }))).body as BuyerPiecePage;
    expect(piece.maker).toBeNull();
    expect(piece.card.maker).toBeNull();
    const profile = await api.handle(get('/maker', { artisan: hiddenMaker }));
    expect(profile.body).toMatchObject({
      artisan: hiddenMaker,
      maker: null,
      crafts: [{ name: 'Sample craft' }],
    });
    expect(JSON.stringify(profile.body)).not.toContain('Sample Maker');
  });

  it('tells a mistyped code, a code no piece has, and a found one with the maker withheld', async () => {
    const w = world();
    const listing = listingOf(w, {});
    expect(
      (
        await bff(w, { provenance: { wellFormed: () => false } }).handle(
          get('/verify', { code: 'X' }),
        )
      ).body,
    ).toEqual({ kind: 'mistyped' });
    expect((await bff(w).handle(get('/verify', { code: 'CQ31REXGRJ15' }))).body).toEqual({
      kind: 'not_found',
    });
    const withheld = page(listing.piece ?? '', {
      maker: { kind: 'withheld', reason: 'PRIVACY.CONSENT_WITHDRAWN' },
      history: [
        { type: 'MakingRecorded', occurredAt: new Date('2026-08-14T00:00:00Z') },
        { type: 'MakerIdentityWithheld', occurredAt: new Date('2026-12-01T00:00:00Z') },
      ],
    });
    const { body } = await bff(w, {
      provenance: { verify: () => Promise.resolve(withheld) },
    }).handle(get('/verify', { code: 'CQ31REXGRJ15' }));
    expect(body).toMatchObject({
      kind: 'found',
      maker: null,
      makerWithheld: true,
      card: { listing: listing.listing },
      heldAt: 'hub',
      timeline: [{ kind: 'wip' }, { kind: 'withheld' }],
    });
  });

  it('searches in Search’s order, offers filters from what was found, and shows matching makers', async () => {
    const w = world();
    const a = listingOf(w, {});
    const b = listingOf(w, { craft: otherCraft });
    const search: SearchContract = {
      searchListings: () =>
        Promise.resolve(
          [b, a].map((l, i) => ({
            listing: l.listing,
            slug: l.slug,
            title: l.title,
            craft: l.craft,
            category: l.category,
            score: 2 - i,
          })),
        ),
    };
    const api = bff(w, { search });
    const found = (await api.handle(get('/search', { q: 'sample' }))).body as BuyerListingPage;
    expect(found.pieces.map(({ listing }) => listing)).toEqual([b.listing, a.listing]);
    expect(found.filters.crafts.map(({ slug }) => slug).sort()).toEqual([
      'other-craft',
      'sample-craft',
    ]);
    expect(found.makers.map(({ name }) => name)).toEqual(['Sample Maker']);
    const filtered = (await api.handle(get('/search', { q: 'sample', craft: 'other-craft' })))
      .body as BuyerListingPage;
    expect(filtered.pieces.map(({ listing }) => listing)).toEqual([b.listing]);
    const maker = (await api.handle(get('/search', { q: 'maker' }))).body as BuyerListingPage;
    expect(maker.makers.map(({ name }) => name)).toEqual(['Sample Maker']);
  });

  it('filters a search by maker, and shows only makers whose name was typed', async () => {
    const w = world();
    const listing = listingOf(w, {});
    const api = bff(w);
    const by = async (maker: string) =>
      ((await api.handle(get('/search', { maker }))).body as BuyerListingPage).pieces.map(
        ({ listing: ref }) => ref,
      );
    expect(await by(shownMaker)).toEqual([listing.listing]);
    expect(await by(hiddenMaker)).toEqual([]);
    const other = (await api.handle(get('/search', { q: 'zellige' }))).body as BuyerListingPage;
    expect(other.makers).toEqual([]);
  });

  it('puts a sold piece last even when it is the newest, and never makes it the hero', async () => {
    const w = world();
    const available = listingOf(w, {});
    const sold = listingOf(
      w,
      {},
      { availability: 'sold', soldAt: new Date('2026-12-12T00:00:00Z') },
    );
    const page = (await bff(w).handle(get('/category', { slug: 'sample-category' })))
      .body as BuyerListingPage;
    expect(page.pieces.map(({ listing: ref }) => ref)).toEqual([available.listing, sold.listing]);
    // Nothing available: no hero, however many pieces have found a home.
    const none = world();
    listingOf(none, {}, { availability: 'sold', soldAt: new Date('2026-12-12T00:00:00Z') });
    expect((await bff(none).handle(get('/home'))).body).toMatchObject({ hero: null, walk: [] });
  });

  it('shows a collection in the editor’s order, with its line, and one with nothing in it', async () => {
    const w = world();
    const [a, b, c] = [listingOf(w, {}), listingOf(w, {}), listingOf(w, {})];
    const collection = (slug: string, listings: string[]): PublicCollection => ({
      collection: ref('coll'),
      slug,
      title: 'Sample collection',
      descriptionMd: 'Pieces for a sample table.\n\nA second paragraph.',
      listings,
      isSynthetic: true,
    });
    // Neither the newest first nor the oldest first.
    w.collections = [
      collection('sample-set', [b.listing, c.listing, a.listing]),
      collection('empty-set', []),
    ];
    const api = bff(w);
    const set = (await api.handle(get('/collection', { slug: 'sample-set' }))).body;
    expect(set).toMatchObject({
      kind: 'collection',
      title: 'Sample collection',
      line: 'Pieces for a sample table.',
    });
    expect((set as BuyerListingPage).pieces.map(({ listing }) => listing)).toEqual([
      b.listing,
      c.listing,
      a.listing,
    ]);
    expect((await api.handle(get('/collection', { slug: 'empty-set' }))).body).toMatchObject({
      pieces: [],
    });
    expect((await api.handle(get('/collection', { slug: 'no-set' }))).status).toBe(404);
    expect((await api.handle(get('/nav'))).body).toMatchObject({
      collections: [
        { slug: 'sample-set', line: 'Pieces for a sample table.' },
        { slug: 'empty-set' },
      ],
    });
  });

  it('serves an approved picture’s bytes, and nothing for anything else', async () => {
    const api = bff(world());
    const found = await api.handle(get(`/pictures/${portrait}/card`));
    expect(found).toMatchObject({
      status: 200,
      headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=300' },
    });
    expect([...(found.body as Uint8Array)]).toEqual([1, 2, 3]);
    expect((await api.handle(get(`/pictures/${portrait}/large`))).status).toBe(404);
    expect((await api.handle(get('/pictures/not-an-asset/card'))).status).toBe(404);
  });

  it('asks every service for what the deployment shows: test accounts outside production only', async () => {
    const w = world();
    listingOf(w, {});
    await bff(w).handle(get('/home'));
    expect(w.views.length).toBeGreaterThan(0);
    expect(w.views.every((v) => v.includeSynthetic)).toBe(true);
  });

  it('builds the home page from what is listed', async () => {
    const w = world();
    const older = listingOf(w, {});
    const newer = listingOf(w, {});
    listingOf(w, {}, { availability: 'sold', soldAt: new Date('2026-12-05T00:00:00Z') });
    const { body } = await bff(w).handle(get('/home'));
    const home = body as {
      hero: BuyerCard;
      walk: BuyerCard[];
      newest: BuyerCard[];
      archive: BuyerCard[];
    };
    expect(home.hero.listing).toBe(newer.listing);
    expect(home.walk.map(({ listing }) => listing)).toEqual([newer.listing, older.listing]);
    expect(home.newest.map(({ listing }) => listing)).toEqual([older.listing]);
    expect(home.archive).toHaveLength(1);
    expect(body).toMatchObject({
      sampleCode: 'CQ31REXGRJ15',
      feature: { name: 'Sample Maker' },
      craftStory: { slug: 'sample-craft', line: 'Black all the way through' },
    });
  });
});

describe('the catalogue’s Markdown on a page', () => {
  it('reads paragraphs and list items, and nothing else', () => {
    expect(textOf('One.\nStill one.\n\n- a\n- **b**\n\n1. c\n2) d\n\n# Heading')).toEqual({
      paragraphs: ['One. Still one.', 'Heading'],
      items: ['a', 'b', 'c', 'd'],
    });
    expect(textOf(null)).toEqual({ paragraphs: [], items: [] });
    // Markup is kept as text: the page escapes it.
    expect(textOf('<script>x</script>').paragraphs).toEqual(['<script>x</script>']);
  });
});

describe('the module (decision 0070)', () => {
  it('shows test accounts’ content in development and tests, never in production', async () => {
    const asked: boolean[] = [];
    const registry = new ContractRegistry();
    registry.bind(CATALOGUE_PAGE, {
      resolveSlug: () => Promise.resolve(null),
      crafts: (v) => {
        asked.push(v.includeSynthetic);
        return Promise.resolve([]);
      },
      categories: () => Promise.resolve([]),
      collections: (v) => {
        asked.push(v.includeSynthetic);
        return Promise.resolve([]);
      },
      listings: (_q, v) => {
        asked.push(v.includeSynthetic);
        return Promise.resolve([]);
      },
    });
    const views: Record<string, boolean> = {};
    for (const env of ['production', 'development', 'test']) {
      asked.length = 0;
      const running = await BFF_BUYER.start({
        env:
          env === 'production'
            ? { BUYER_SITE_ORIGIN: 'https://shop.example.test' }
            : { KALAKAR_ENV: env },
        contracts: registry,
        provide: () => undefined,
      });
      const [api] = running.bffs ?? [];
      expect((await api?.handle(get('/nav')))?.status).toBe(200);
      views[env] = asked.every(Boolean) && asked.length > 0;
      expect(asked.every((x) => x === asked[0])).toBe(true);
    }
    expect(views).toEqual({ production: false, development: true, test: true });
  });
});

describe('public video visibility and delivery', () => {
  it('accepts one inclusive range and bounds every offset', () => {
    expect(byteWindow(undefined, 4)).toEqual({ start: 0, end: 3, partial: false });
    expect(byteWindow('bytes=1-2', 4)).toEqual({ start: 1, end: 2, partial: true });
    expect(byteWindow('BYTES=0-0', 4)).toEqual({ start: 0, end: 0, partial: true });
    expect(byteWindow('bytes=2-', 4)).toEqual({ start: 2, end: 3, partial: true });
    expect(byteWindow('bytes=1-200', 4)).toEqual({ start: 1, end: 3, partial: true });
    expect(byteWindow('bytes=-1', 4)).toEqual({ start: 3, end: 3, partial: true });
    expect(byteWindow('bytes=-20', 4)).toEqual({ start: 0, end: 3, partial: true });
    for (const bad of [
      '',
      'bytes=-',
      'bytes=-0',
      'bytes=4-',
      'bytes=2-1',
      'bytes=0-0,2-3',
      'bytes=0-2a',
      'bits=1-2',
      'bytes=0-1.4',
      'bytes=-9007199254740992',
      'bytes=0-9007199254740992',
      'bytes=--5',
      '0'.repeat(100),
      'bytes=' + '0'.repeat(100) + '-1',
      'bytes=4-5',
    ]) {
      expect(byteWindow(bad, 4)).toBeNull();
    }
    expect(byteWindow(undefined, 0)).toBeNull();
  });

  it('links a maker, piece and cited work in progress while checking scope on each read', async () => {
    const w = world();
    const item = listingOf(w, {});
    if (!item.piece) throw new Error('Missing test subject');
    const id = fromDisplayId('piece', item.piece);
    const movie: PublicVideo = {
      asset: ref('asset'),
      subjectId: id,
      usage: 'piece_video',
      depictsPerson: true,
      width: 1280,
      height: 720,
      durationMs: 1000,
      hasAudio: false,
      sizes: { '720p': 4, '480p': 3, poster: 2 },
    };
    const maker = {
      ...movie,
      asset: ref('asset'),
      subjectId: fromDisplayId('artisan', shownMaker),
      usage: 'artisan_at_work' as const,
    };
    const hidden = {
      ...maker,
      asset: ref('asset'),
      subjectId: fromDisplayId('artisan', hiddenMaker),
    };
    const wip = { ...movie, asset: ref('asset'), usage: 'work_in_progress' as const };
    const all = [movie, maker, hidden, wip];
    let reads = 0;
    const videos: NonNullable<MediaPageContract['videos']> = {
      list: () => Promise.resolve(all),
      find: (asset) => Promise.resolve(all.find((x) => x.asset === asset) ?? null),
      read: (_ref, _part, start, end) => {
        reads++;
        return Promise.resolve(new Uint8Array([2, 4, 6, 8]).slice(start, end + 1));
      },
    };
    const history = page(item.piece, { making: [{ asset: wip.asset, seq: 1, shown: true }] });
    let shown = true;
    const api = bff(w, {
      videos,
      provenance: { verify: () => Promise.resolve(shown ? history : null) },
    });
    const piece = (await api.handle(get('/piece', { slug: item.slug }))).body as BuyerPiecePage;
    expect(piece.videos?.map((x) => x.asset)).toEqual([movie.asset]);
    expect(piece.timeline[0]?.videos?.map((x) => x.asset)).toEqual([wip.asset]);
    expect(JSON.stringify(piece.videos)).not.toContain(id);
    expect((await api.handle(get('/maker', { artisan: shownMaker }))).body).toMatchObject({
      videos: [{ asset: maker.asset }],
    });
    expect((await api.handle(get('/maker', { artisan: hiddenMaker }))).body).not.toHaveProperty(
      'videos',
    );
    const path = (v: PublicVideo, part = '720p') => '/videos/' + v.asset + '/' + part;
    const request = (range: string) => ({
      ...get(path(movie)),
      browser: {
        range,
        adminRequest: false,
        cookie: undefined,
        origin: undefined,
        host: undefined,
        fetchSite: undefined,
        ip: null,
        userAgent: null,
      },
    });
    expect(await api.handle(request('bytes=1-2'))).toMatchObject({
      status: 206,
      body: new Uint8Array([4, 6]),
      headers: {
        'accept-ranges': 'bytes',
        'content-range': 'bytes 1-2/4',
        'content-length': '2',
        'content-type': 'video/mp4',
        'cache-control': 'private, no-store',
      },
    });
    expect(await api.handle(get(path(maker, 'poster')))).toMatchObject({
      status: 200,
      body: new Uint8Array([2, 4]),
      headers: { 'content-type': 'image/jpeg' },
    });
    expect((await api.handle(get(path(wip, '480p')))).status).toBe(200);
    expect(await api.handle(request('bytes=4-'))).toMatchObject({
      status: 416,
      headers: { 'content-range': 'bytes */4' },
    });
    const verify = get('/verify', { code: 'CQ31REXGRJ15' });
    expect((await api.handle(verify)).body).toMatchObject({
      timeline: [{ videos: [{ asset: wip.asset }] }],
    });
    w.listings = [{ ...item, artisan: hiddenMaker }];
    expect((await api.handle(verify)).body).toMatchObject({ timeline: [{ kind: 'wip' }] });
    expect(JSON.stringify((await api.handle(verify)).body)).not.toContain(wip.asset);
    expect((await api.handle(get(path(movie)))).status).toBe(404);
    expect((await api.handle(get(path(wip)))).status).toBe(404);
    w.listings = [];
    expect(JSON.stringify((await api.handle(verify)).body)).not.toContain(wip.asset);
    w.listings = [item];
    shown = false;
    for (const key of [
      path(wip),
      path(hidden),
      path(movie, 'master'),
      path(movie) + '/unexpected',
      '/videos/x/poster',
    ]) {
      expect((await api.handle(get(key))).status).toBe(404);
    }
    expect((await bff(w, { videos, synthetic: false }).handle(request('bytes=0-'))).status).toBe(
      404,
    );
    w.listings = [];
    expect((await api.handle(request('bytes=0-'))).status).toBe(404);
    expect(reads).toBe(3);
  });
});
