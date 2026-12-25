import { describe, expect, it } from '@jest/globals';
import {
  CATALOGUE_DESK,
  ContractRegistry,
  type BffRequest,
  type CatalogueContract,
} from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

// The catalogue in the console (checklist 1.45–1.49): each route asks SVC-05 exactly what was sent,
// answers in the wire form, and a refusal by the database's own rule names the rule. Invented data.
const person = mint('user');
const signedIn = (path: string, body: unknown): BffRequest => ({
  method: 'POST',
  path,
  query: {},
  body,
  correlationId: 'synthetic-correlation',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4318',
    origin: 'http://localhost:4318',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});

const at = new Date('2026-12-11T10:00:00Z');
const craft = mint('craft').displayId;
const listingRef = mint('listing').displayId;
const collectionRef = mint('coll').displayId;
const category = newUuidV7();
const craftView = { craft, slug: 'sample-craft', name: 'Sample', version: 1, createdAt: at };
const categoryView = {
  category,
  slug: 'sample',
  name: 'Sample',
  status: 'active',
  retiredReasonCode: null,
};
const text = {
  kind: 'craft',
  subject: craft,
  locale: 'en-IN',
  state: 'draft',
  fields: { name: 'Sample' },
  version: 1,
  updatedAt: at,
};
const listing = {
  listing: listingRef,
  kind: 'unique',
  piece: mint('piece').displayId,
  craft,
  category,
  artisan: mint('artisan').displayId,
  slug: 'sample-piece',
  status: 'published',
  publishedAt: at,
  unpublishReasonCode: null,
  reviewReasonCode: null,
  version: 3,
};
const collection = {
  collection: collectionRef,
  slug: null,
  status: 'draft',
  listings: [listingRef],
  version: 2,
};
const codes = {
  listing: ['LISTING.SYNTHETIC_REASON'],
  category: [],
  collection: [],
  synthetic: true,
};

const calls: { method: string; args: unknown[] }[] = [];
const answers: Readonly<Record<string, unknown>> = {
  directory: [
    {
      kind: 'craft',
      subject: craft,
      slug: 'sample-craft',
      published: { version: 1, title: 'Sample' },
      draft: null,
      addresses: [{ slug: 'sample-craft', issuedAt: at.toISOString() }],
    },
  ],
  listCrafts: [craftView],
  createCraft: craftView,
  listCategories: [categoryView],
  createCategory: categoryView,
  retireCategory: categoryView,
  changeSlug: undefined,
  texts: [text],
  saveText: text,
  publishText: text,
  listListings: [listing],
  createListing: listing,
  publishListing: listing,
  unpublishListing: listing,
  listCollections: [collection],
  createCollection: collection,
  setCollectionListings: collection,
  publishCollection: collection,
  unpublishCollection: collection,
  codes,
};
const contracts = new ContractRegistry();
contracts.bind(
  CATALOGUE_DESK,
  new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (_caller: unknown, ...args: unknown[]) => {
          calls.push({ method, args });
          return Promise.resolve(answers[method]);
        },
    },
  ) as CatalogueContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

const newCraft = { craft, slug: 'sample-craft', name: 'Sample craft' };
const newCategory = { category, slug: 'sample', name: 'Sample' };
const retirement = { category, reasonCode: 'CATEGORY.SYNTHETIC_REASON' };
const slugChange = { namespace: 'craft', subject: craft, slug: 'sample-two' };
const draft = { kind: 'craft', subject: craft, locale: 'hi-IN', fields: { name: 'नमूना' } };
const publication = { kind: 'craft', subject: craft, locale: 'en-IN' };
const newListing = { listing: listingRef, piece: mint('piece').displayId, category };
const listingPublication = { listing: listingRef, slug: 'sample-piece' };
const listingUnpublication = { listing: listingRef, reasonCode: 'LISTING.SYNTHETIC_REASON' };
const order = { collection: collectionRef, listings: [listingRef] };

describe('each catalogue route', () => {
  it.each<[string, unknown, string, unknown[]]>([
    ['/catalogue/directory', null, 'directory', []],
    ['/catalogue/crafts', null, 'listCrafts', []],
    ['/catalogue/crafts/create', newCraft, 'createCraft', [newCraft]],
    ['/catalogue/categories', null, 'listCategories', []],
    ['/catalogue/categories/create', newCategory, 'createCategory', [newCategory]],
    ['/catalogue/categories/retire', retirement, 'retireCategory', [retirement]],
    ['/catalogue/slugs/change', slugChange, 'changeSlug', [slugChange]],
    [
      '/catalogue/texts',
      { kind: 'craft', subject: craft },
      'texts',
      [{ kind: 'craft', subject: craft }],
    ],
    ['/catalogue/texts/save', draft, 'saveText', [draft]],
    ['/catalogue/texts/publish', publication, 'publishText', [publication]],
    ['/catalogue/listings', null, 'listListings', []],
    ['/catalogue/listings/create', newListing, 'createListing', [newListing]],
    ['/catalogue/listings/publish', listingPublication, 'publishListing', [listingPublication]],
    [
      '/catalogue/listings/unpublish',
      listingUnpublication,
      'unpublishListing',
      [listingUnpublication],
    ],
    ['/catalogue/collections', null, 'listCollections', []],
    [
      '/catalogue/collections/create',
      { collection: collectionRef },
      'createCollection',
      [{ collection: collectionRef }],
    ],
    ['/catalogue/collections/listings', order, 'setCollectionListings', [order]],
    ['/catalogue/codes', null, 'codes', []],
  ])('%s asks for exactly that', async (path, body, method, args) => {
    const response = await ask(path, body);
    // A change with nothing to say back answers 204.
    expect(response.status).toBe(method === 'changeSlug' ? 204 : 200);
    expect(calls).toEqual([{ method, args }]);
  });

  it('answers in the wire form', async () => {
    expect((await ask('/catalogue/directory', null)).body).toEqual(answers['directory']);
    expect((await ask('/catalogue/crafts', null)).body).toEqual([
      { ...craftView, createdAt: at.toISOString() },
    ]);
    expect((await ask('/catalogue/texts/save', draft)).body).toEqual({
      ...text,
      updatedAt: at.toISOString(),
    });
    expect((await ask('/catalogue/listings/publish', listingPublication)).body).toEqual({
      ...listing,
      publishedAt: at.toISOString(),
    });
    expect((await ask('/catalogue/collections/listings', order)).body).toEqual(collection);
  });

  it('refuses a body that is not what it takes, before anything is asked', async () => {
    for (const [path, body] of [
      ['/catalogue/directory', { isSynthetic: false }],
      ['/catalogue/crafts/create', { ...newCraft, slug: 'Not A Slug' }],
      ['/catalogue/crafts/create', { ...newCraft, craft: 'craft_x' }],
      ['/catalogue/texts/save', { ...draft, locale: 'fr-FR' }],
      ['/catalogue/texts/save', { ...draft, kind: 'artisan' }],
      ['/catalogue/listings/unpublish', { ...listingUnpublication, reasonCode: 'free text' }],
      ['/catalogue/collections/listings', { ...order, listings: ['listing_x'] }],
      ['/catalogue/slugs/change', { ...slugChange, namespace: 'piece' }],
    ] as const) {
      expect([path, (await ask(path, body)).status]).toEqual([path, 400]);
      expect(calls).toEqual([]);
    }
  });
});

describe('what SVC-05 refuses', () => {
  const refusing = async (code: string, rules: readonly string[] = []) => {
    const registry = new ContractRegistry();
    registry.bind(CATALOGUE_DESK, {
      listCrafts: () => Promise.reject(Object.assign(new Error(code), { code, rules })),
    } as unknown as CatalogueContract);
    return adminBff(registry).handle(signedIn('/catalogue/crafts', null));
  };

  it('names the database rule that refused a write (1.49)', async () => {
    const response = await refusing('CATALOGUE.REFUSED', ['listing_published_has_slug']);
    expect(response).toMatchObject({
      status: 422,
      body: {
        code: 'CATALOGUE.REFUSED',
        title: 'The catalogue refused this under its rule listing_published_has_slug',
      },
    });
  });

  it('says what a piece lacks before it can be offered', async () => {
    expect(
      await refusing('CATALOGUE.PIECE_NOT_READY', ['approved photograph', 'price']),
    ).toMatchObject({
      status: 409,
      body: { title: 'The piece is not ready to be offered: approved photograph, price' },
    });
  });

  it.each([
    ['CATALOGUE.NOT_CONFIGURED', 503],
    ['CATALOGUE.UNKNOWN_SUBJECT', 404],
    ['CATALOGUE.BAD_CRAFT', 422],
    ['CATALOGUE.BAD_CATEGORY', 422],
    ['CATALOGUE.BAD_SLUG', 422],
    ['CATALOGUE.BAD_LISTING', 422],
    ['CATALOGUE.BAD_COLLECTION', 422],
    ['CATALOGUE.BAD_TEXT', 422],
    ['CATALOGUE.CONFLICT', 409],
    ['CATALOGUE.SLUG_TAKEN', 409],
    ['CATALOGUE.SLUG_DIFFERS', 409],
    ['CATALOGUE.CHANGED_MEANWHILE', 409],
    ['CATALOGUE.CODE_UNKNOWN', 422],
    ['CATALOGUE.NO_DRAFT', 409],
    ['CATALOGUE.UNKNOWN_CRAFT', 409],
    ['CATALOGUE.UNKNOWN_CATEGORY', 409],
    ['CATALOGUE.UNKNOWN_LISTING', 409],
    ['CATALOGUE.PIECE_HAS_LISTING', 409],
    ['CATALOGUE.NO_ROOT_TEXT', 409],
    ['CATALOGUE.NOT_PUBLISHED', 409],
    ['CATALOGUE.REFUSED', 422],
    ['CATALOGUE.PIECE_NOT_READY', 409],
    ['PIECE.BAD_PRICE', 422],
    ['PIECE.PRICE_BELOW_PAYOUT', 409],
  ])('is told in words: %s', async (code, status) => {
    const response = await refusing(code);
    expect(response).toMatchObject({ status, body: { status, code } });
    expect(JSON.stringify(response.body)).not.toMatch(/internal|undefined/);
  });

  it.each(['CATALOGUE.NOT_SAVED', 'CATALOGUE.SCHEMA_NOT_APPLIED'])(
    'is not told when it is a fault of ours: %s',
    async (code) => {
      await expect(refusing(code)).rejects.toThrow(code);
    },
  );
});
