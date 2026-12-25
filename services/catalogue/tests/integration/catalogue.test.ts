import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  CATALOGUE_DESK,
  CATALOGUE_FEED,
  CATALOGUE_PAGE,
  ContractRegistry,
  PIECE_DESK,
  type CatalogueContract,
  type CatalogueFeedContract,
  type CataloguePageContract,
  type PieceContract,
  type PieceView,
  type RunningModule,
} from '@kalakar/contracts';
import {
  PieceRetired,
  PieceStateChanged,
  PublicProfileChanged,
  rfc3339,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, parseDisplayId, toDisplayId } from '@kalakar/ids';
import { createMongo, readClauseNames, type ServiceMongo } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';
import {
  needsElevation,
  type AccessRequest,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { startMongo, type TestMongo } from '@kalakar/testing';
import { named } from '../../src/application/store.js';
import { CATALOGUE, CLAUSES } from '../../src/index.js';

// Catalogue (tasks 1.45–1.49, 1.51; DM-10): every craft, category, listing and word here is a
// labelled sample (decision 0059), every code a labelled synthetic one (decision 0067).
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const editor = person();
/** Not a test account. */
const real = person();
let asked: AccessRequest[] = [];
let denied: Permission | undefined;

let mongo: TestMongo | undefined;
let root: ServiceMongo | undefined;
let running: RunningModule | undefined;
let desk: CatalogueContract;
let page: CataloguePageContract;
let feed: CatalogueFeedContract;
const pieces = new Map<string, PieceView>();

beforeAll(async () => {
  mongo = await startMongo(['DM-10']);
  root = createMongo({ uri: mongo.rootUri, database: 'kalakar_catalogue' });
  const contracts = new ContractRegistry();
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      asked.push(request);
      const { caller, permission } = request;
      if (permission === denied || ![editor.actor, real.actor].includes(caller.actor)) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: caller.actor,
            correlationId: caller.correlationId,
            isSynthetic: caller.actor !== real.actor,
          },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: needsElevation(request)
            ? { kind: 'step_up', elevationId: caller.sessionId }
            : { kind: 'none' },
        },
      });
    },
  });
  const pieceDesk: Pick<PieceContract, 'viewPiece'> = {
    viewPiece: (_caller, ref) => {
      const found = pieces.get(ref);
      return found === undefined
        ? Promise.reject(Object.assign(new Error('PIECE.UNKNOWN'), { code: 'PIECE.UNKNOWN' }))
        : Promise.resolve(found);
    },
  };
  contracts.bind(PIECE_DESK, pieceDesk as PieceContract);
  running = await CATALOGUE.start({
    env: { CATALOGUE_MONGODB_URI: mongo.appUri('DM-10', 'kalakar_catalogue') },
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  desk = contracts.resolve(CATALOGUE_DESK);
  page = contracts.resolve(CATALOGUE_PAGE);
  feed = contracts.resolve(CATALOGUE_FEED);
}, 300_000);

afterAll(async () => {
  await running?.stop?.();
  await root?.close();
  await mongo?.stop();
});

const db = () => {
  if (root === undefined) throw new Error('Expected the database');
  return root.db;
};
const outboxOf = (aggregate: string) =>
  db()
    .collection('outbox')
    .find({ aggregate_id: aggregate })
    .sort({ aggregate_version: 1 })
    .toArray()
    .then((rows) =>
      rows.map((row) => ({
        type: row['event_type'] as string,
        version: row['aggregate_version'] as number,
        payload: (row['envelope'] as { payload: Record<string, unknown> }).payload,
      })),
    );
const slugOf = () => `sample-${newUuidV7().slice(-12)}`;
const craftRef = () => toDisplayId('craft', newId('craft'));

async function sampleCraft(caller = editor) {
  return desk.createCraft(caller, {
    craft: craftRef(),
    slug: slugOf(),
    name: 'Sample craft (placeholder)',
  });
}

async function sampleCategory() {
  return desk.createCategory(editor, {
    category: newUuidV7(),
    slug: slugOf(),
    name: 'Sample category (placeholder)',
  });
}

/** A piece as Piece would report it: documented, with everything a listed piece needs. */
function pieceOf(craft: string, over: Partial<PieceView> = {}): PieceView {
  const ref = toDisplayId('piece', newId('piece'));
  const piece: PieceView = {
    piece: ref,
    artisan: toDisplayId('artisan', newId('artisan')),
    craft,
    clusterId: newUuidV7(),
    state: 'documented',
    stateChangedAt: new Date(),
    location: 'with_artisan',
    locationChangedAt: new Date(),
    stockPosture: 'village_held',
    holdRule: null,
    holdRulesVersion: null,
    dimensionsMm: null,
    weightG: null,
    verificationRef: 'CQ31REXGRJ15',
    primaryAsset: toDisplayId('asset', newId('asset')),
    shopPriceMinor: '250000',
    pricingVersion: 'pricing.bands@1',
    agreedPayoutMinor: null,
    tag: null,
    createdAt: new Date(),
    ...over,
  };
  pieces.set(ref, piece);
  return piece;
}

async function draftListing(craft: string, category: string, over: Partial<PieceView> = {}) {
  const piece = pieceOf(craft, over);
  const listing = await desk.createListing(editor, {
    listing: toDisplayId('listing', newId('listing')),
    piece: piece.piece,
    category,
  });
  return { piece, listing };
}

async function titled(listing: string) {
  await desk.saveText(editor, {
    kind: 'listing',
    subject: listing,
    locale: 'en-IN',
    fields: { title: 'Sample piece (placeholder title)' },
  });
  await desk.publishText(editor, { kind: 'listing', subject: listing, locale: 'en-IN' });
}

const delivered = (draft: EnvelopeDraft) => ({ ...draft, recorded_at: rfc3339(new Date()) });
const consumerOf = (group: string): Consumer => {
  const found = running?.consumers?.find((c) => c.group === group);
  if (found === undefined) throw new Error(`no consumer ${group}`);
  return found;
};

describe('a refused write names its rule (1.49, DM-10 §01)', () => {
  it('knows every clause name the live validators carry, in order', async () => {
    expect(await readClauseNames(db())).toEqual(CLAUSES);
  });

  it('turns a refusal into the clause that refused it, and a duplicate into its index', async () => {
    if (mongo === undefined) throw new Error('Expected the database');
    const app = createMongo({
      uri: mongo.appUri('DM-10', 'kalakar_catalogue'),
      database: 'kalakar_catalogue',
    });
    try {
      const at = new Date();
      const craft = {
        _id: newUuidV7(),
        slug: 'Not A Slug',
        version: 1,
        is_synthetic: true,
        created_by: editor.actor,
        created_at: at,
        updated_at: at,
      };
      await expect(
        named('craft', () => app.db.collection<typeof craft>('craft').insertOne(craft)),
      ).rejects.toMatchObject({ code: 'CATALOGUE.REFUSED', rules: ['craft_slug_format'] });
      const ok = { ...craft, _id: newUuidV7(), slug: slugOf() };
      await app.db.collection<typeof craft>('craft').insertOne(ok);
      await expect(
        named('craft', () =>
          app.db.collection<typeof craft>('craft').insertOne({ ...ok, _id: newUuidV7() }),
        ),
      ).rejects.toMatchObject({ code: 'CATALOGUE.REFUSED', rules: ['craft_by_slug'] });
    } finally {
      await app.close();
    }
  });
});

describe('crafts, categories and their words (1.45, 1.48)', () => {
  it('creates a craft with its root name, says so, and is the same craft when sent again', async () => {
    const input = { craft: craftRef(), slug: slugOf(), name: 'Sample craft (placeholder)' };
    const craft = await desk.createCraft(editor, input);
    expect(asked.at(-1)).toMatchObject({ permission: 'catalogue.craft.manage' });
    expect(craft).toMatchObject({
      craft: input.craft,
      slug: input.slug,
      name: input.name,
      version: 1,
    });
    expect(await desk.createCraft(editor, input)).toEqual(craft);
    await expect(
      desk.createCraft(editor, { ...input, name: 'Another name' }),
    ).rejects.toMatchObject({
      code: 'CATALOGUE.CONFLICT',
    });
    await expect(desk.createCraft(editor, { ...input, craft: craftRef() })).rejects.toMatchObject({
      code: 'CATALOGUE.SLUG_TAKEN',
    });
    expect(await outboxOf(input.craft)).toEqual([
      {
        type: 'CraftUpdated',
        version: 1,
        payload: { slug: input.slug, root_name: input.name, aggregate_version: 1 },
      },
    ]);
    expect((await desk.listCrafts(editor)).map(({ craft: ref }) => ref)).toContain(input.craft);
    expect((await desk.listCrafts(real)).map(({ craft: ref }) => ref)).not.toContain(input.craft);
  });

  it('keeps the staff directory scoped while showing separate titles, drafts and historical addresses', async () => {
    const craft = await sampleCraft();
    const peer = await sampleCraft(real);
    const category = await sampleCategory();
    const { listing } = await draftListing(craft.craft, category.category);
    const collection = toDisplayId('coll', newId('coll'));
    await desk.createCollection(editor, { collection });
    await desk.saveText(editor, {
      kind: 'collection',
      subject: collection,
      locale: 'en-IN',
      fields: { title: 'Synthetic collection', description_md: 'Unpublished synthetic body' },
    });
    const slug = slugOf();
    await desk.changeSlug(editor, { namespace: 'craft', subject: craft.craft, slug });
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'en-IN',
      fields: { name: 'Synthetic replacement title', summary: 'Sample private summary' },
    });
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'hi-IN',
      fields: { name: 'नमूना' },
    });
    const directory = await desk.directory(editor);
    expect(asked.at(-1)?.permission).toBe('catalogue.view');
    const row = directory.find((x) => x.subject === craft.craft);
    expect(row).toMatchObject({
      kind: 'craft',
      slug,
      published: { title: craft.name, version: 1 },
      draft: { title: 'Synthetic replacement title', version: 1 },
    });
    expect(row?.addresses.map((a) => a.slug).sort()).toEqual([slug, craft.slug].sort());
    expect(JSON.stringify(row)).not.toContain(editor.actor);
    expect(JSON.stringify(row)).not.toContain('Sample private summary');
    expect(directory.find((x) => x.subject === listing.listing)).toMatchObject({
      kind: 'listing',
      draft: null,
      published: null,
      addresses: [],
      slug: null,
    });
    expect(directory.find((x) => x.subject === collection)).toMatchObject({
      kind: 'collection',
      draft: { title: 'Synthetic collection' },
    });
    expect(JSON.stringify(directory)).not.toContain('Unpublished synthetic body');
    expect(directory.find((x) => x.subject === peer.craft)).toBeUndefined();
    const other = (await desk.directory(real)).map((x) => x.subject);
    expect(other).toContain(category.category);
    expect(other).toContain(peer.craft);
    for (const hidden of [listing.listing, collection, craft.craft])
      expect(other).not.toContain(hidden);
    denied = 'catalogue.view';
    try {
      await expect(desk.directory(editor)).rejects.toThrow();
    } finally {
      denied = undefined;
    }
  });

  it('keeps every slug: an old one redirects for ever and is never another craft’s', async () => {
    const craft = await sampleCraft();
    const first = craft.slug;
    const second = slugOf();
    await desk.changeSlug(editor, { namespace: 'craft', subject: craft.craft, slug: second });
    expect(await page.resolveSlug('craft', first)).toEqual({
      namespace: 'craft',
      subject: craft.craft,
      slug: first,
      currentSlug: second,
      redirect: true,
    });
    expect((await page.resolveSlug('craft', second))?.redirect).toBe(false);
    const other = await sampleCraft();
    await expect(
      desk.changeSlug(editor, { namespace: 'craft', subject: other.craft, slug: first }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.SLUG_TAKEN' });
    // A craft may go back to a slug it once had.
    await desk.changeSlug(editor, { namespace: 'craft', subject: craft.craft, slug: first });
    expect((await page.resolveSlug('craft', second))?.currentSlug).toBe(first);
    expect(
      (await outboxOf(craft.craft)).map(({ type, version, payload }) => [
        type,
        version,
        payload['slug'],
      ]),
    ).toEqual([
      ['CraftUpdated', 1, first],
      ['CraftUpdated', 2, second],
      ['CraftUpdated', 3, first],
    ]);
    expect(await page.resolveSlug('craft', 'never-issued')).toBeNull();
  });

  it('keeps drafts apart from what buyers read, by locale, under the right permissions', async () => {
    const craft = await sampleCraft();
    asked = [];
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'en-IN',
      fields: { name: 'Sample craft, renamed (placeholder)', summary: 'Sample summary' },
    });
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'hi-IN',
      fields: { name: 'नमूना शिल्प (प्लेसहोल्डर)' },
    });
    expect(asked.map(({ permission }) => permission)).toEqual([
      'catalogue.content.edit',
      'catalogue.translation.edit',
    ]);
    // Not published yet: buyers still read the first name.
    expect(
      (await desk.listCrafts(editor)).find(({ craft: ref }) => ref === craft.craft)?.name,
    ).toBe('Sample craft (placeholder)');
    const published = await desk.publishText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'en-IN',
    });
    expect(asked.at(-1)).toMatchObject({ permission: 'catalogue.content.publish' });
    expect(published).toMatchObject({ state: 'published', version: 2 });
    expect((await outboxOf(craft.craft)).at(-1)).toMatchObject({
      type: 'CraftUpdated',
      version: 2,
      payload: { root_name: 'Sample craft, renamed (placeholder)' },
    });
    expect(
      (await desk.texts(editor, { kind: 'craft', subject: craft.craft })).map(
        ({ locale, state }) => [locale, state],
      ),
    ).toEqual([
      ['en-IN', 'published'],
      ['hi-IN', 'draft'],
    ]);
    for (const fields of [
      { title: 'A listing field on a craft' },
      // Another kind's field beside a proper name is refused here, not left to the database.
      { name: 'Sample craft (placeholder)', title: 'A listing field on a craft' },
      { summary: 'No name' },
      { name: ' ' },
    ]) {
      await expect(
        desk.saveText(editor, { kind: 'craft', subject: craft.craft, locale: 'en-IN', fields }),
      ).rejects.toMatchObject({ code: 'CATALOGUE.BAD_TEXT' });
    }
    await expect(
      desk.publishText(editor, { kind: 'craft', subject: craft.craft, locale: 'en-IN' }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.NO_DRAFT' });
  });

  it('creates and retires a category, for a reason only a test account has yet', async () => {
    const category = await sampleCategory();
    expect(category).toMatchObject({ status: 'active', name: 'Sample category (placeholder)' });
    expect(await desk.codes(real)).toEqual({
      listing: [],
      category: [],
      collection: [],
      synthetic: false,
    });
    await expect(
      desk.retireCategory(real, {
        category: category.category,
        reasonCode: 'CATEGORY.SYNTHETIC_REASON',
      }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.CODE_UNKNOWN' });
    const retired = await desk.retireCategory(editor, {
      category: category.category,
      reasonCode: 'CATEGORY.SYNTHETIC_REASON',
    });
    expect(retired).toMatchObject({
      status: 'retired',
      retiredReasonCode: 'CATEGORY.SYNTHETIC_REASON',
    });
  });
});

describe('listings (1.46, DM-10 §09)', () => {
  it('lists a ready piece under its own craft, published only with its words, and unpublished for a reason', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const { piece, listing } = await draftListing(craft.craft, category.category);
    expect(asked.at(-1)).toMatchObject({ permission: 'catalogue.edit' });
    expect(listing).toMatchObject({
      kind: 'unique',
      piece: piece.piece,
      craft: craft.craft,
      artisan: piece.artisan,
      status: 'draft',
      slug: null,
    });
    // One listing per piece, for life.
    await expect(
      desk.createListing(editor, {
        listing: toDisplayId('listing', newId('listing')),
        piece: piece.piece,
        category: category.category,
      }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.PIECE_HAS_LISTING' });
    const slug = slugOf();
    await expect(
      desk.publishListing(editor, { listing: listing.listing, slug }),
    ).rejects.toMatchObject({
      code: 'CATALOGUE.NO_ROOT_TEXT',
    });
    await titled(listing.listing);
    const published = await desk.publishListing(editor, { listing: listing.listing, slug });
    expect(asked.at(-1)).toMatchObject({ permission: 'catalogue.publish' });
    expect(published).toMatchObject({ status: 'published', slug, version: 3 });
    expect(await desk.publishListing(editor, { listing: listing.listing, slug })).toEqual(
      published,
    );
    // Only an editor's own codes: never one no one wrote, nor one only a consumer may write.
    for (const reasonCode of ['LISTING.NEVER_WRITTEN', 'LISTING.PIECE_RETIRED']) {
      await expect(
        desk.unpublishListing(editor, { listing: listing.listing, reasonCode }),
      ).rejects.toMatchObject({ code: 'CATALOGUE.CODE_UNKNOWN' });
    }
    const unpublished = await desk.unpublishListing(editor, {
      listing: listing.listing,
      reasonCode: 'LISTING.SYNTHETIC_REASON',
    });
    expect(unpublished).toMatchObject({
      status: 'unpublished',
      unpublishReasonCode: 'LISTING.SYNTHETIC_REASON',
    });
    const again = await desk.publishListing(editor, { listing: listing.listing, slug });
    expect(again).toMatchObject({ status: 'published', unpublishReasonCode: null });
    // The title published on a draft moved its version on (2) and said nothing: no page existed.
    expect((await outboxOf(listing.listing)).map(({ type, version }) => [type, version])).toEqual([
      ['ListingPublished', 3],
      ['ListingUnpublished', 4],
      ['ListingPublished', 5],
    ]);
    const [first] = await outboxOf(listing.listing);
    expect(first?.payload).toEqual({
      listing_kind: 'unique',
      piece_ref: piece.piece,
      sibling_set_ref: null,
      craft_ref: craft.craft,
      category_id: category.category,
      slug,
      aggregate_version: 3,
    });
  });

  it('publishes nothing a buyer could not be shown: the piece must be documented, referenced, photographed and priced', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const { listing } = await draftListing(craft.craft, category.category, {
      state: 'draft',
      primaryAsset: null,
      shopPriceMinor: null,
      pricingVersion: null,
    });
    await titled(listing.listing);
    await expect(
      desk.publishListing(editor, { listing: listing.listing, slug: slugOf() }),
    ).rejects.toMatchObject({
      code: 'CATALOGUE.PIECE_NOT_READY',
      rules: ['state draft', 'approved photograph', 'price'],
    });
    expect(
      (await outboxOf(listing.listing)).filter(({ type }) => type === 'ListingPublished'),
    ).toEqual([]);
  });

  it('refuses a piece whose craft is not in the taxonomy, and a retired category', async () => {
    const category = await sampleCategory();
    await expect(draftListing(craftRef(), category.category)).rejects.toMatchObject({
      code: 'CATALOGUE.UNKNOWN_CRAFT',
    });
    const craft = await sampleCraft();
    await desk.retireCategory(editor, {
      category: category.category,
      reasonCode: 'CATEGORY.SYNTHETIC_REASON',
    });
    await expect(draftListing(craft.craft, category.category)).rejects.toMatchObject({
      code: 'CATALOGUE.UNKNOWN_CATEGORY',
    });
    // A real account's piece is listed only under a real craft.
    await expect(
      desk.createListing(real, {
        listing: toDisplayId('listing', newId('listing')),
        piece: pieceOf(craft.craft).piece,
        category: (await sampleCategory()).category,
      }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.UNKNOWN_CRAFT' });
  });

  it('keeps a listing’s old slug leading to it', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const { listing } = await draftListing(craft.craft, category.category);
    await titled(listing.listing);
    const slug = slugOf();
    await desk.publishListing(editor, { listing: listing.listing, slug });
    const next = slugOf();
    await desk.changeSlug(editor, { namespace: 'listing', subject: listing.listing, slug: next });
    expect(await page.resolveSlug('listing', slug)).toMatchObject({
      subject: listing.listing,
      currentSlug: next,
      redirect: true,
    });
    expect((await outboxOf(listing.listing)).at(-1)).toMatchObject({
      type: 'ListingUpdated',
      payload: { slug: next, review_reason_code: null },
    });
  });
});

describe('collections (1.47, DM-10 §11)', () => {
  it('holds listings in order, says so on every change, and publishes under a slug', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const a = (await draftListing(craft.craft, category.category)).listing.listing;
    const b = (await draftListing(craft.craft, category.category)).listing.listing;
    const ref = toDisplayId('coll', newId('coll'));
    expect(await desk.createCollection(editor, { collection: ref })).toMatchObject({
      status: 'draft',
      listings: [],
    });
    const set = await desk.setCollectionListings(editor, { collection: ref, listings: [b, a] });
    expect(set.listings).toEqual([b, a]);
    const reordered = await desk.setCollectionListings(editor, { collection: ref, listings: [a] });
    expect(reordered.listings).toEqual([a]);
    await expect(
      desk.setCollectionListings(editor, { collection: ref, listings: [a, a] }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.BAD_COLLECTION' });
    await expect(
      desk.setCollectionListings(editor, {
        collection: ref,
        listings: [toDisplayId('listing', newId('listing'))],
      }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.UNKNOWN_LISTING' });
    // A real account's collection never holds a test account's listing.
    const realRef = toDisplayId('coll', newId('coll'));
    await desk.createCollection(real, { collection: realRef });
    await expect(
      desk.setCollectionListings(real, { collection: realRef, listings: [a] }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.UNKNOWN_LISTING' });
    const slug = slugOf();
    expect(await desk.publishCollection(editor, { collection: ref, slug })).toMatchObject({
      status: 'published',
      slug,
    });
    await desk.unpublishCollection(editor, {
      collection: ref,
      reasonCode: 'COLLECTION.SYNTHETIC_REASON',
    });
    expect(
      (await outboxOf(ref)).map(({ type, version, payload }) => [
        type,
        version,
        payload['status'],
        payload['listing_refs'],
      ]),
    ).toEqual([
      ['CollectionChanged', 1, 'draft', []],
      ['CollectionChanged', 2, 'draft', [b, a]],
      ['CollectionChanged', 3, 'draft', [a]],
      ['CollectionChanged', 4, 'published', [a]],
      ['CollectionChanged', 5, 'unpublished', [a]],
    ]);
  });
});

describe('what Catalogue hears (1.51, DM-10 §13)', () => {
  it('unpublishes the listing of a retired or rejected piece, and ignores the piece topic otherwise', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const { piece, listing } = await draftListing(craft.craft, category.category);
    await titled(listing.listing);
    await desk.publishListing(editor, { listing: listing.listing, slug: slugOf() });
    const context = { actor: editor.actor, correlationId: editor.correlationId, isSynthetic: true };
    const lifecycle = consumerOf('catalogue.listing_lifecycle');
    const documented = delivered(
      PieceStateChanged.create({
        aggregateId: piece.piece,
        context,
        payload: {
          piece_ref: piece.piece,
          from_state: 'draft',
          to_state: 'documented',
          reason_code: null,
        },
      }),
    );
    expect(await lifecycle.handle(documented)).toBe('handled');
    expect(
      await db().collection('processed_event').countDocuments({ event_id: documented.event_id }),
    ).toBe(0);
    const retired = delivered(
      PieceRetired.create({
        aggregateId: piece.piece,
        context,
        payload: {
          piece_ref: piece.piece,
          from_state: 'listed',
          reason_code: 'PIECE.SYNTHETIC_WITHDRAWAL',
        },
      }),
    );
    expect(await lifecycle.handle(retired)).toBe('handled');
    expect(await lifecycle.handle(retired)).toBe('duplicate');
    const after = (await desk.listListings(editor)).find(
      ({ listing: ref }) => ref === listing.listing,
    );
    expect(after).toMatchObject({
      status: 'unpublished',
      unpublishReasonCode: 'LISTING.PIECE_RETIRED',
    });
    const audit = await db().collection('outbox').findOne({
      event_type: 'AuditRecorded',
      'envelope.payload.entity_id': listing.listing,
      'envelope.payload.action': 'unpublished',
    });
    expect(audit?.['envelope']).toMatchObject({
      actor: 'system:catalogue.listing_lifecycle',
      payload: { permission_used: 'catalogue.record' },
    });
    // A piece rejected at the hub, or written off, takes its page down too, each with its own code.
    for (const [toState, code] of [
      ['rejected', 'LISTING.PIECE_REJECTED'],
      ['written_off', 'LISTING.PIECE_WRITTEN_OFF'],
    ] as const) {
      const other = await draftListing(craft.craft, category.category);
      await titled(other.listing.listing);
      await desk.publishListing(editor, { listing: other.listing.listing, slug: slugOf() });
      const changed = delivered(
        PieceStateChanged.create({
          aggregateId: other.piece.piece,
          context,
          payload: {
            piece_ref: other.piece.piece,
            from_state: 'listed',
            to_state: toState,
            reason_code: 'PIECE.SYNTHETIC_REASON',
          },
        }),
      );
      expect(await lifecycle.handle(changed)).toBe('handled');
      expect(
        (await desk.listListings(editor)).find(({ listing: ref }) => ref === other.listing.listing),
      ).toMatchObject({ status: 'unpublished', unpublishReasonCode: code });
    }
  });

  it('flags every listing of a maker no longer shown for review, and says so of a published one', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const maker = toDisplayId('artisan', newId('artisan'));
    const first = await draftListing(craft.craft, category.category, { artisan: maker });
    const second = await draftListing(craft.craft, category.category, { artisan: maker });
    const someoneElse = await draftListing(craft.craft, category.category);
    await titled(first.listing.listing);
    await desk.publishListing(editor, { listing: first.listing.listing, slug: slugOf() });
    const consent = consumerOf('catalogue.maker_consent');
    const shown = delivered(
      PublicProfileChanged.create({
        aggregateId: maker,
        context: { actor: editor.actor, correlationId: editor.correlationId, isSynthetic: true },
        payload: {
          public_display_name: 'Sample maker',
          public_village: null,
          public_story: null,
          consent_seq: 1,
          withheld_reason: null,
        },
      }),
    );
    expect(await consent.handle(shown)).toBe('handled');
    const withdrawn = delivered(
      PublicProfileChanged.create({
        aggregateId: maker,
        context: { actor: editor.actor, correlationId: editor.correlationId, isSynthetic: true },
        payload: {
          public_display_name: null,
          public_village: null,
          public_story: null,
          consent_seq: 2,
          withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
        },
      }),
    );
    expect(await consent.handle(withdrawn)).toBe('handled');
    expect(await consent.handle(withdrawn)).toBe('duplicate');
    const flagged = new Map(
      (await desk.listListings(editor)).map((l) => [l.listing, l.reviewReasonCode]),
    );
    expect(flagged.get(first.listing.listing)).toBe('LISTING.MAKER_CONSENT_WITHDRAWN');
    expect(flagged.get(second.listing.listing)).toBe('LISTING.MAKER_CONSENT_WITHDRAWN');
    expect(flagged.get(someoneElse.listing.listing)).toBeNull();
    expect((await outboxOf(first.listing.listing)).at(-1)).toMatchObject({
      type: 'ListingUpdated',
      payload: { review_reason_code: 'LISTING.MAKER_CONSENT_WITHDRAWN' },
    });
  });
});

describe('what Search reads (1.50, DM-15 §12)', () => {
  it('gives a published listing with its published words and every name of its craft', async () => {
    const craft = await sampleCraft();
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'hi-IN',
      fields: { name: 'नमूना शिल्प (प्लेसहोल्डर)' },
    });
    await desk.publishText(editor, { kind: 'craft', subject: craft.craft, locale: 'hi-IN' });
    const category = await sampleCategory();
    const { piece, listing } = await draftListing(craft.craft, category.category);
    const listingId = parseDisplayId(listing.listing).id;
    await titled(listing.listing);
    // A draft listing is not there for Search.
    expect(await feed.publishedListing(listingId)).toBeNull();
    const slug = slugOf();
    await desk.publishListing(editor, { listing: listing.listing, slug });
    // A description saved but not published is not there either.
    await desk.saveText(editor, {
      kind: 'listing',
      subject: listing.listing,
      locale: 'en-IN',
      fields: {
        title: 'Sample piece (placeholder title)',
        description_md: 'Sample description (placeholder)',
      },
    });
    // Nor a craft's new name still in draft.
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'en-IN',
      fields: { name: 'Sample craft, renamed in draft (placeholder)' },
    });
    const read = await feed.publishedListing(listingId);
    expect(read).toEqual({
      listingId,
      kind: 'unique',
      pieceId: parseDisplayId(piece.piece).id,
      craftId: parseDisplayId(craft.craft).id,
      categoryId: category.category,
      artisanId: parseDisplayId(piece.artisan).id,
      slug,
      text: {
        en_IN: { title: 'Sample piece (placeholder title)', description: null },
        hi_IN: null,
      },
      craftNames: expect.any(Array),
      publishedAt: expect.any(Date),
      version: 3,
      isSynthetic: true,
    });
    expect([...(read?.craftNames ?? [])].sort()).toEqual(
      ['Sample craft (placeholder)', 'नमूना शिल्प (प्लेसहोल्डर)'].sort(),
    );
    await desk.publishText(editor, { kind: 'listing', subject: listing.listing, locale: 'en-IN' });
    await desk.saveText(editor, {
      kind: 'listing',
      subject: listing.listing,
      locale: 'hi-IN',
      fields: { title: 'नमूना वस्तु (प्लेसहोल्डर)' },
    });
    // A locale with only a draft has no words for Search yet.
    expect((await feed.publishedListing(listingId))?.text.hi_IN).toBeNull();
    await desk.publishText(editor, { kind: 'listing', subject: listing.listing, locale: 'hi-IN' });
    expect(await feed.publishedListing(listingId)).toMatchObject({
      text: {
        en_IN: {
          title: 'Sample piece (placeholder title)',
          description: 'Sample description (placeholder)',
        },
        hi_IN: { title: 'नमूना वस्तु (प्लेसहोल्डर)', description: null },
      },
      version: 5,
    });
    expect(await feed.publishedListingIdsOfCraft(parseDisplayId(craft.craft).id)).toEqual([
      listingId,
    ]);
    await desk.unpublishListing(editor, {
      listing: listing.listing,
      reasonCode: 'LISTING.SYNTHETIC_REASON',
    });
    expect(await feed.publishedListing(listingId)).toBeNull();
    expect(await feed.publishedListingIdsOfCraft(parseDisplayId(craft.craft).id)).toEqual([]);
    expect(await feed.publishedListing(newUuidV7())).toBeNull();
  });

  it('gives every published listing a page at a time, in the order of their IDs', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const made: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const { listing } = await draftListing(craft.craft, category.category);
      await titled(listing.listing);
      await desk.publishListing(editor, { listing: listing.listing, slug: slugOf() });
      made.push(parseDisplayId(listing.listing).id);
    }
    const { listing: draft } = await draftListing(craft.craft, category.category);
    const all = (await feed.publishedListings(null, 1000)).map(({ listingId }) => listingId);
    expect(all).toEqual([...all].sort());
    expect(all).toEqual(expect.arrayContaining(made));
    expect(all).not.toContain(parseDisplayId(draft.listing).id);
    const sorted = [...made].sort();
    const [first, second] = sorted;
    if (first === undefined || second === undefined) throw new Error('Expected listings');
    const after = all[all.indexOf(first) + 1];
    expect((await feed.publishedListings(first, 1)).map(({ listingId }) => listingId)).toEqual([
      after,
    ]);
    expect(await feed.publishedListings(null, 2)).toHaveLength(2);
    expect(await feed.publishedListingIdsOfCraft(parseDisplayId(craft.craft).id)).toEqual(
      expect.arrayContaining(made),
    );
  });
});

describe('access', () => {
  it('asks before anything, and keeps test accounts and real people apart', async () => {
    denied = 'catalogue.edit';
    try {
      await expect(draftListing(craftRef(), newUuidV7())).rejects.toMatchObject({
        decision: { kind: 'deny' },
      });
    } finally {
      denied = undefined;
    }
    const craft = await sampleCraft();
    await expect(
      desk.changeSlug(real, { namespace: 'craft', subject: craft.craft, slug: slugOf() }),
    ).rejects.toMatchObject({ code: 'CATALOGUE.UNKNOWN_SUBJECT' });
    await expect(desk.texts(real, { kind: 'craft', subject: craft.craft })).rejects.toMatchObject({
      code: 'CATALOGUE.UNKNOWN_SUBJECT',
    });
  });
});

describe('what the buyer site reads (1.52–1.55)', () => {
  it('gives crafts and categories by their published names, test accounts only when asked', async () => {
    const craft = await sampleCraft();
    const realCraft = await desk.createCraft(real, {
      craft: craftRef(),
      slug: slugOf(),
      name: 'Real sample craft (placeholder)',
    });
    // Words saved but not published are not read.
    await desk.saveText(editor, {
      kind: 'craft',
      subject: craft.craft,
      locale: 'en-IN',
      fields: { name: 'Sample craft (placeholder)', summary: 'A draft summary' },
    });
    const shown = await page.crafts({ includeSynthetic: true });
    expect(shown.find(({ craft: ref }) => ref === craft.craft)).toMatchObject({
      slug: craft.slug,
      name: 'Sample craft (placeholder)',
      summary: null,
      isSynthetic: true,
    });
    const forBuyers = await page.crafts({ includeSynthetic: false });
    expect(forBuyers.some(({ craft: ref }) => ref === craft.craft)).toBe(false);
    expect(forBuyers.find(({ craft: ref }) => ref === realCraft.craft)).toMatchObject({
      isSynthetic: false,
    });
    const names = shown.map(({ name }) => name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en-IN')));
    const category = await sampleCategory();
    const retired = await sampleCategory();
    await desk.retireCategory(editor, {
      category: retired.category,
      reasonCode: 'CATEGORY.SYNTHETIC_REASON',
    });
    const categories = await page.categories();
    expect(categories.find(({ category: id }) => id === category.category)).toEqual({
      category: category.category,
      slug: category.slug,
      name: 'Sample category (placeholder)',
    });
    expect(categories.some(({ category: id }) => id === retired.category)).toBe(false);
  });

  it('gives published listings only, newest first, by craft, category, maker, piece or ID', async () => {
    const craft = await sampleCraft();
    const other = await sampleCraft();
    const category = await sampleCategory();
    const maker = toDisplayId('artisan', newId('artisan'));
    const first = await draftListing(craft.craft, category.category, { artisan: maker });
    const second = await draftListing(craft.craft, category.category);
    const elsewhere = await draftListing(other.craft, category.category);
    const draft = await draftListing(craft.craft, category.category, { artisan: maker });
    for (const { listing } of [first, second, elsewhere]) {
      await titled(listing.listing);
      await desk.publishListing(editor, { listing: listing.listing, slug: slugOf() });
    }
    const view = { includeSynthetic: true };
    const ofCraft = await page.listings({ craft: craft.craft }, view);
    expect(ofCraft.map(({ listing }) => listing)).toEqual([
      second.listing.listing,
      first.listing.listing,
    ]);
    expect(ofCraft[1]).toMatchObject({
      piece: first.piece.piece,
      craft: craft.craft,
      category: category.category,
      artisan: maker,
      title: 'Sample piece (placeholder title)',
      descriptionMd: null,
      isSynthetic: true,
    });
    expect((await page.listings({ artisan: maker }, view)).map(({ listing }) => listing)).toEqual([
      first.listing.listing,
    ]);
    expect(
      (await page.listings({ piece: elsewhere.piece.piece }, view)).map(({ listing }) => listing),
    ).toEqual([elsewhere.listing.listing]);
    expect(
      (await page.listings({ listings: [draft.listing.listing, first.listing.listing] }, view)).map(
        ({ listing }) => listing,
      ),
    ).toEqual([first.listing.listing]);
    expect(
      (await page.listings({ category: category.category, limit: 1 }, view)).map(
        ({ listing }) => listing,
      ),
    ).toEqual([elsewhere.listing.listing]);
    expect(await page.listings({ craft: craft.craft }, { includeSynthetic: false })).toEqual([]);
    expect(await page.listings({ craft: 'not-a-craft' }, view)).toEqual([]);
    expect(await page.listings({ piece: 'not-a-piece' }, view)).toEqual([]);
    // Unpublished, it is gone from every public read.
    await desk.unpublishListing(editor, {
      listing: second.listing.listing,
      reasonCode: 'LISTING.SYNTHETIC_REASON',
    });
    expect(
      (await page.listings({ craft: craft.craft }, view)).map(({ listing }) => listing),
    ).toEqual([first.listing.listing]);
  });

  it('gives a published collection with its published listings in the editor’s order', async () => {
    const craft = await sampleCraft();
    const category = await sampleCategory();
    const a = await draftListing(craft.craft, category.category);
    const b = await draftListing(craft.craft, category.category);
    const hidden = await draftListing(craft.craft, category.category);
    for (const { listing } of [a, b]) {
      await titled(listing.listing);
      await desk.publishListing(editor, { listing: listing.listing, slug: slugOf() });
    }
    const ref = toDisplayId('coll', newId('coll'));
    await desk.createCollection(editor, { collection: ref });
    await desk.setCollectionListings(editor, {
      collection: ref,
      listings: [b.listing.listing, hidden.listing.listing, a.listing.listing],
    });
    expect(
      (await page.collections({ includeSynthetic: true })).some((c) => c.collection === ref),
    ).toBe(false);
    await desk.saveText(editor, {
      kind: 'collection',
      subject: ref,
      locale: 'en-IN',
      fields: { title: 'Sample collection (placeholder)', description_md: 'A sample line.' },
    });
    await desk.publishText(editor, { kind: 'collection', subject: ref, locale: 'en-IN' });
    const slug = slugOf();
    await desk.publishCollection(editor, { collection: ref, slug });
    expect(
      (await page.collections({ includeSynthetic: true })).find((c) => c.collection === ref),
    ).toEqual({
      collection: ref,
      slug,
      title: 'Sample collection (placeholder)',
      descriptionMd: 'A sample line.',
      listings: [b.listing.listing, a.listing.listing],
      isSynthetic: true,
    });
    expect(
      (await page.collections({ includeSynthetic: false })).some((c) => c.collection === ref),
    ).toBe(false);
  });
});
