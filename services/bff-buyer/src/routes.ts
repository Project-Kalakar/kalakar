import type {
  Bff,
  BffResponse,
  GiftingContract,
  BuyerAuthContract,
  OrderContract,
  PaymentIntentsContract,
  PublicListing,
  PublicView,
} from '@kalakar/contracts';
import {
  BUYER_ACCESS_COOKIE,
  BUYER_PICTURE_PATH,
  BUYER_VIDEO_PATH,
  buyerOperations,
  type BuyerCard,
  type BuyerListingPage,
  type BuyerMaker,
  type BuyerOperation,
  type BuyerOutput,
  type BuyerTimelineStep,
} from '@kalakar/contracts/buyer';
import { isDisplayId } from '@kalakar/ids';
import { playVideo } from './videos.js';
import { buyerAuthRoutes } from './auth.js';
import { Reader, makerMatches, type Sources } from './compose.js';
import { standInPayRoutes } from './pay.js';
import { gifting } from './gifting.js';
import { buyerShopRoutes } from './shop.js';
import { lineOf, textOf } from './text.js';

const MOST = 500;
const RAIL = 4;
const WALK = 8;

type Answer<K extends BuyerOperation> = BuyerOutput<K> | { readonly moved: string } | null;
type Handler<K extends BuyerOperation> = (
  query: Record<string, string>,
  reader: Reader,
) => Promise<Answer<K>>;

const problem = (status: number, title: string): BffResponse => ({
  status,
  body: { type: 'about:blank', title, status },
  headers: { 'content-type': 'application/problem+json' },
});

const emptyFilters = { crafts: [], categories: [], makers: [] };

/**
 * The buyer site's BFF (task 1.52). Public page reads are separate from buyer and gifting writes. Each page is
 * read from the services' public contracts and checked against its wire form before it leaves.
 */
export function buyerBff(
  sources: Sources,
  view: PublicView,
  account?: {
    readonly gifting?: () => GiftingContract;
    readonly auth: () => BuyerAuthContract;
    readonly siteOrigin: string;
    /** The shop's routes (stage 3, decision 0096); absent, the site only reads. */
    readonly order?: () => OrderContract;
    /** SVC-10's intents (decision 0097): each order's payment, and the stand-in's page. */
    readonly payments?: () => PaymentIntentsContract;
  },
): Bff {
  const auth = account === undefined ? null : buyerAuthRoutes(account.auth, account.siteOrigin);
  const noPayments = () => ({ view: () => Promise.resolve(null) });
  const shop =
    account?.order === undefined
      ? null
      : buyerShopRoutes({
          order: account.order,
          payments: account.payments ?? noPayments,
          sources,
          view,
          siteOrigin: account.siteOrigin,
        });
  const pay = account?.payments === undefined ? null : standInPayRoutes(account.payments);
  const handlers: { [K in BuyerOperation]: Handler<K> } = {
    giftingMode: () =>
      Promise.resolve({ sample: view.includeSynthetic && account?.gifting !== undefined }),
    async nav(_query, reader) {
      const catalogue = reader.sources.catalogue();
      const [crafts, collections, categories] = await Promise.all([
        reader.crafts(),
        catalogue.collections(view),
        catalogue.categories(),
      ]);
      return {
        crafts: crafts.map(({ name, slug }) => ({ name, slug })),
        collections: collections.map(({ title, slug, descriptionMd }) => ({
          title,
          slug,
          line: lineOf(descriptionMd),
        })),
        categories: categories.map(({ name, slug }) => ({ name, slug })),
      };
    },

    async home(_query, reader) {
      const catalogue = reader.sources.catalogue();
      const [listings, collections, crafts] = await Promise.all([
        catalogue.listings({ limit: 60 }, view),
        catalogue.collections(view),
        reader.crafts(),
      ]);
      const cards = await reader.cards(listings);
      const available = cards.filter(({ availability }) => availability !== 'sold');
      const sold = cards
        .filter(({ availability }) => availability === 'sold')
        .sort((a, b) => (b.soldAt ?? '').localeCompare(a.soldAt ?? ''));
      const [hero] = available;
      const shownMakers = [
        ...new Set(cards.flatMap(({ maker }) => (maker === null ? [] : [maker.artisan]))),
      ];
      const makers = await reader.makers(shownMakers);
      const withStory = [...makers.values()].find(
        (maker) => maker.maker.kind === 'shown' && maker.maker.story !== null,
      );
      const feature = await reader.maker(withStory);
      const genuine = crafts.find((craft) => textOf(craft.identificationMd).items.length > 0);
      const craftCard =
        genuine === undefined ? undefined : cards.find((card) => card.craft?.slug === genuine.slug);
      const [collection] = collections;
      const collectionCards =
        collection === undefined
          ? []
          : cards.filter((card) => collection.listings.includes(card.listing));
      const heroPiece =
        hero === undefined
          ? undefined
          : listings.find((listing) => listing.listing === hero.listing)?.piece;
      const heroCode =
        heroPiece === undefined || heroPiece === null
          ? null
          : ((await reader.pieces([heroPiece])).get(heroPiece)?.verificationRef ?? null);
      return {
        hero: hero ?? null,
        walk: available.slice(0, WALK),
        newest: available.filter((card) => card !== hero).slice(0, RAIL),
        archive: sold.slice(0, 3),
        feature,
        craftStory:
          genuine === undefined
            ? null
            : {
                name: genuine.name,
                slug: genuine.slug,
                line: textOf(genuine.identificationMd).items[0] ?? null,
                picture: craftCard?.picture ?? null,
              },
        collectionStory:
          collection === undefined
            ? null
            : {
                title: collection.title,
                slug: collection.slug,
                line: lineOf(collection.descriptionMd),
                picture: collectionCards[0]?.picture ?? null,
              },
        crafts: crafts.map(({ name, slug }) => ({ name, slug })),
        sampleCode: heroCode,
      };
    },

    async crafts(_query, reader) {
      const [crafts, listings] = await Promise.all([
        reader.crafts(),
        reader.sources.catalogue().listings({ limit: MOST }, view),
      ]);
      return crafts.map((craft) => ({
        name: craft.name,
        slug: craft.slug,
        summary: craft.summary,
        pieces: listings.filter((listing) => listing.craft === craft.craft).length,
      }));
    },

    async craft(query, reader) {
      const slug = query['slug'] ?? '';
      const found = await reader.sources.catalogue().resolveSlug('craft', slug);
      if (found === null) return null;
      if (found.redirect) return { moved: found.currentSlug };
      const craft = await reader.craftByRef(found.subject);
      if (craft === undefined) return null;
      const [gi, listings] = await Promise.all([
        reader.sources.provenance().registrationsOfCraft(craft.craft),
        reader.sources.catalogue().listings({ craft: craft.craft, limit: MOST }, view),
      ]);
      const pieces = await reader.cards(listings);
      const makers = await reader.makers([...new Set(listings.map(({ artisan }) => artisan))]);
      const shown: BuyerMaker[] = [];
      for (const maker of makers.values()) {
        const full = await reader.maker(maker);
        if (full !== null) shown.push(full);
      }
      return {
        craft: craft.craft,
        slug: craft.slug,
        name: craft.name,
        summary: craft.summary,
        history: textOf(craft.historyMd),
        technique: textOf(craft.techniqueMd),
        genuine: textOf(craft.identificationMd),
        giContext: textOf(craft.giContextMd),
        care: textOf(craft.careMd),
        gi: [...gi],
        pieces,
        makers: shown,
        isSample: craft.isSynthetic,
      };
    },

    async category(query, reader) {
      const catalogue = reader.sources.catalogue();
      const found = await catalogue.resolveSlug('category', query['slug'] ?? '');
      if (found === null) return null;
      if (found.redirect) return { moved: found.currentSlug };
      const category = (await catalogue.categories()).find((c) => c.category === found.subject);
      if (category === undefined) return null;
      const listings = await catalogue.listings({ category: category.category, limit: MOST }, view);
      return {
        kind: 'category',
        title: category.name,
        line: null,
        slug: category.slug,
        pieces: await reader.cards(listings),
        makers: [],
        filters: emptyFilters,
      };
    },

    async collection(query, reader) {
      const catalogue = reader.sources.catalogue();
      const found = await catalogue.resolveSlug('collection', query['slug'] ?? '');
      if (found === null) return null;
      if (found.redirect) return { moved: found.currentSlug };
      const collection = (await catalogue.collections(view)).find(
        (c) => c.collection === found.subject,
      );
      if (collection === undefined) return null;
      const listings = await catalogue.listings({ listings: collection.listings }, view);
      // In the editor's order, not the newest first.
      const ordered = collection.listings.flatMap((ref) =>
        listings.filter(({ listing }) => listing === ref),
      );
      return {
        kind: 'collection',
        title: collection.title,
        line: lineOf(collection.descriptionMd),
        slug: collection.slug,
        pieces: await reader.cards(ordered),
        makers: [],
        filters: emptyFilters,
      };
    },

    async search(query, reader) {
      const catalogue = reader.sources.catalogue();
      const words = (query['q'] ?? '').trim();
      let listings: readonly PublicListing[];
      if (words === '') {
        listings = await catalogue.listings({ limit: MOST }, view);
      } else {
        const hits = await reader.sources
          .search()
          .searchListings(words, { limit: 50, includeSynthetic: view.includeSynthetic });
        const found = await catalogue.listings(
          { listings: hits.map(({ listing }) => listing) },
          view,
        );
        // Best match first, as Search ranked them.
        listings = hits.flatMap(({ listing }) => found.filter((l) => l.listing === listing));
      }
      const [cards, categories] = await Promise.all([
        reader.cards(listings),
        catalogue.categories(),
      ]);
      const categoryOf = new Map(listings.map((l) => [l.listing, l.category]));
      const filters: BuyerListingPage['filters'] = {
        crafts: unique(cards.flatMap(({ craft }) => (craft === null ? [] : [craft]))),
        categories: unique(
          cards.flatMap((card) => {
            const category = categories.find((c) => c.category === categoryOf.get(card.listing));
            return category === undefined ? [] : [{ name: category.name, slug: category.slug }];
          }),
        ),
        makers: [
          ...new Map(
            cards.flatMap(({ maker }) =>
              maker === null ? [] : [[maker.artisan, { artisan: maker.artisan, name: maker.name }]],
            ),
          ).values(),
        ],
      };
      const picked = cards.filter(
        (card) =>
          (query['craft'] === undefined || card.craft?.slug === query['craft']) &&
          (query['maker'] === undefined || card.maker?.artisan === query['maker']) &&
          (query['category'] === undefined ||
            categories.find((c) => c.category === categoryOf.get(card.listing))?.slug ===
              query['category']),
      );
      // Makers whose public name matches, shown first (README §6, Listing filters).
      const all = await catalogue.listings({ limit: MOST }, view);
      const makers = await reader.makers([...new Set(all.map(({ artisan }) => artisan))]);
      const shown: BuyerMaker[] = [];
      for (const maker of makers.values()) {
        const full = await reader.maker(maker);
        if (full !== null) shown.push(full);
      }
      return {
        kind: 'search',
        title: words,
        line: null,
        slug: null,
        pieces: picked,
        makers: makerMatches(shown, words),
        filters,
      };
    },

    async foundAHome(_query, reader) {
      const listings = await reader.sources.catalogue().listings({ limit: MOST }, view);
      const sold = (await reader.cards(listings))
        .filter(({ availability }) => availability === 'sold')
        .sort((a, b) => (b.soldAt ?? '').localeCompare(a.soldAt ?? ''));
      return {
        kind: 'archive',
        title: 'Found a home',
        line: null,
        slug: null,
        pieces: sold,
        makers: [],
        filters: emptyFilters,
      };
    },

    async piece(query, reader) {
      const catalogue = reader.sources.catalogue();
      const found = await catalogue.resolveSlug('listing', query['slug'] ?? '');
      if (found === null) return null;
      if (found.redirect) return { moved: found.currentSlug };
      const [listing] = await catalogue.listings({ listings: [found.subject] }, view);
      if (listing?.piece === null || listing === undefined) return null;
      const [card] = await reader.cards([listing]);
      const piece = (await reader.pieces([listing.piece])).get(listing.piece);
      if (card === undefined || piece === undefined) return null;
      const [makers, craft, categories, pictures, page, byMaker, inCraft] = await Promise.all([
        reader.makers([listing.artisan]),
        reader.craftByRef(listing.craft),
        catalogue.categories(),
        reader.piecePictures([piece]),
        piece.verificationRef === null
          ? Promise.resolve(null)
          : reader.sources.provenance().verify(piece.verificationRef),
        catalogue.listings({ artisan: listing.artisan, limit: RAIL + 1 }, view),
        catalogue.listings({ craft: listing.craft, limit: RAIL + 1 }, view),
      ]);
      const others = (list: readonly PublicListing[]) =>
        list.filter(({ listing: ref }) => ref !== listing.listing).slice(0, RAIL);
      const category = categories.find((c) => c.category === listing.category);
      return {
        card,
        availabilityConfidence: await reader.sources.confidence().read(piece.piece, view),
        description: textOf(listing.descriptionMd),
        category: category === undefined ? null : { name: category.name, slug: category.slug },
        sizeMm: piece.dimensionsMm,
        weightG: piece.weightG,
        heldAt: piece.heldAt,
        verificationRef: piece.verificationRef,
        pictures: pictures.get(piece.piece) ?? [],
        ...(await reader.clips(
          piece.piece,
          'piece_video',
          makers.get(listing.artisan)?.maker.kind === 'shown',
        )),
        maker: await reader.maker(makers.get(listing.artisan)),
        timeline: page === null ? [] : await reader.timeline(page, piece, card),
        care: textOf(craft?.careMd),
        gi: page === null ? [] : page.gi.map(({ giName }) => ({ giName })),
        byMaker: await reader.cards(others(byMaker)),
        inCraft: await reader.cards(others(inCraft)),
      };
    },

    async maker(query, reader) {
      const artisan = query['artisan'] ?? '';
      const found = (await reader.makers([artisan])).get(artisan);
      if (found === undefined) return null;
      const listings = await reader.sources.catalogue().listings({ artisan, limit: MOST }, view);
      const cards = await reader.cards(listings);
      const crafts = await reader.crafts();
      return {
        artisan,
        maker: await reader.maker(found),
        ...(found.maker.kind === 'shown'
          ? await reader.clips(artisan, 'artisan_at_work', true)
          : {}),
        crafts: found.crafts.flatMap((ref) => {
          const craft = crafts.find(({ craft: c }) => c === ref);
          return craft === undefined ? [] : [{ name: craft.name, slug: craft.slug }];
        }),
        available: cards.filter(({ availability }) => availability !== 'sold'),
        sold: cards.filter(({ availability }) => availability === 'sold'),
      };
    },

    async verify(query, reader) {
      const provenance = reader.sources.provenance();
      const typed = query['code'] ?? '';
      if (!provenance.wellFormed(typed)) return { kind: 'mistyped' };
      const page = await provenance.verify(typed);
      if (page === null) return { kind: 'not_found' };
      const catalogue = reader.sources.catalogue();
      const [listings, pieces, craft] = await Promise.all([
        catalogue.listings({ piece: page.piece }, view),
        reader.pieces([page.piece]),
        reader.craftByRef(page.craft),
      ]);
      const [card] = await reader.cards(listings);
      const piece = pieces.get(page.piece);
      // The maker only where both Provenance's mirror and Artisan show them (DM-07 §08).
      const artisan = card?.maker?.artisan;
      const maker =
        page.maker.kind === 'shown' && artisan !== undefined
          ? {
              artisan,
              name: page.maker.displayName,
              village: page.maker.village,
              story: textOf(page.maker.story),
              portrait: null,
            }
          : null;
      return {
        kind: 'found',
        verificationRef: page.verificationRef,
        card: card ?? null,
        craft: craft === undefined ? null : { name: craft.name, slug: craft.slug },
        maker,
        makerWithheld: page.maker.kind === 'withheld',
        sizeMm: piece?.dimensionsMm ?? null,
        heldAt: piece?.heldAt ?? null,
        weightG: piece?.weightG ?? null,
        timeline: await reader.timeline(page, piece, card),
        gi: page.gi.map(({ giName }) => ({ giName })),
      };
    },
  };

  const routes = new Map<string, BuyerOperation>(
    (Object.keys(buyerOperations) as BuyerOperation[]).map((id) => [buyerOperations[id].path, id]),
  );

  async function picture(path: string): Promise<BffResponse> {
    const [, asset = '', profile = ''] = path.slice(BUYER_PICTURE_PATH.length).split('/');
    if (!isDisplayId('asset', asset)) return problem(404, 'not found');
    const found = await sources.media().picture(asset, profile);
    if (found === null) return problem(404, 'not found');
    return {
      status: 200,
      body: found.bytes,
      headers: {
        'content-type': found.contentType,
        'cache-control': 'public, max-age=300',
        'x-content-type-options': 'nosniff',
      },
    };
  }

  return {
    name: 'buyer',
    accessCookie: BUYER_ACCESS_COOKIE,
    isPublic: (method, path) => {
      if (method === 'POST' && path === '/gifting') return true;
      if (auth?.owns(method, path) === true) return auth.isPublic(method, path);
      if (shop?.owns(method, path) === true) return shop.isPublic(method, path);
      if (pay?.owns(method, path) === true) return true;
      return method === 'GET';
    },
    async handle(request) {
      if (request.method === 'POST' && request.path === '/gifting') {
        if (!view.includeSynthetic || account?.gifting === undefined)
          return problem(404, 'not found');
        return gifting(request, account.siteOrigin, account.gifting);
      }
      if (auth?.owns(request.method, request.path) === true) return auth.handle(request);
      if (shop?.owns(request.method, request.path) === true) return shop.handle(request);
      if (pay?.owns(request.method, request.path) === true) return pay.handle(request);
      if (request.method !== 'GET') return problem(405, 'method not allowed');
      if (request.path.startsWith(BUYER_VIDEO_PATH + '/'))
        return playVideo(new Reader(sources, view), request.path, request.browser?.range);
      if (request.path.startsWith(BUYER_PICTURE_PATH + '/')) return picture(request.path);
      const id = routes.get(request.path);
      if (id === undefined) return problem(404, 'not found');
      const operation = buyerOperations[id];
      const query = operation.query.safeParse(flat(request.query));
      if (!query.success) return problem(400, 'Check the address');
      const reader = new Reader(sources, view);
      const handle = handlers[id] as Handler<typeof id>;
      const answer = await handle(query.data as Record<string, string>, reader);
      if (answer === null) return problem(404, 'not found');
      if ('moved' in answer && typeof answer.moved === 'string') {
        return { status: 200, body: { moved: answer.moved } };
      }
      return { status: 200, body: operation.output.parse(answer) };
    },
  };
}

function flat(query: Readonly<Record<string, string | readonly string[]>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query)) {
    const one = typeof value === 'string' ? value : value[0];
    if (one !== undefined && one !== '') out[key] = one;
  }
  return out;
}

function unique<T extends { readonly slug: string }>(items: readonly T[]): T[] {
  return [...new Map(items.map((item) => [item.slug, item])).values()];
}

export type { BuyerCard, BuyerTimelineStep };
