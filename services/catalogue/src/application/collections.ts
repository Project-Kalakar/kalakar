import type { CatalogueContract, CollectionView } from '@kalakar/contracts';
import { CollectionChanged } from '@kalakar/events';
import { fromDisplayId, isDisplayId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import type { ClientSession } from '@kalakar/mongo';
import { authorise, type Authority, type Caller, type Permission } from '@kalakar/permissions';
import { CatalogueError } from '../domain/errors.js';
import {
  collections as store,
  named,
  writeCatalogueAudit,
  writeCatalogueEvent,
  type CatalogueDeps,
  type CollectionDocument,
} from './store.js';
import { codesFor } from './taxonomy.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODE = /^[A-Z]+\.[A-Z][A-Z_]*$/;

/**
 * Collections (task 1.47, DM-10 §11): what a collection is, its slug and words, its listings in
 * order, and whether its page exists. When and how it is featured is Campaign's (SVC-19). Every
 * change is announced as CollectionChanged with the listings in order; membership lives outside the
 * collection document, one entry per listing, so it cannot grow without bound.
 */
export function collections(
  deps: CatalogueDeps,
): Pick<
  CatalogueContract,
  | 'listCollections'
  | 'createCollection'
  | 'setCollectionListings'
  | 'publishCollection'
  | 'unpublishCollection'
> {
  const { mongo } = deps;
  const db = mongo.db;
  const c = store(db);
  const now = deps.now ?? (() => new Date());

  const view = async (collection: CollectionDocument): Promise<CollectionView> => {
    const entries = await c.entry
      .find({ collection_id: collection._id })
      .sort({ position: 1 })
      .toArray();
    return {
      collection: toDisplayId('coll', collection._id as Id<'coll'>),
      slug: collection.slug ?? null,
      status: collection.status,
      listings: entries.map((entry) => toDisplayId('listing', entry.listing_id as Id<'listing'>)),
      version: collection.version,
    };
  };

  const collectionFor = async (caller: Caller, ref: string, permission: Permission) => {
    if (!isDisplayId('coll', ref)) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    const authority = await authorise(deps.access(), { caller, permission });
    const found = await c.collection.findOne({ _id: fromDisplayId('coll', ref) });
    if (found?.is_synthetic !== authority.context.isSynthetic) {
      throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    }
    return { found, authority };
  };

  /** A conditional move of the collection, its event at the new version, and its audit record. */
  const move = async (
    session: ClientSession,
    found: CollectionDocument,
    update: Record<string, unknown>,
    authority: Authority,
    action: string,
    at: Date,
  ) => {
    const next = await named(
      'collection',
      () =>
        c.collection.findOneAndUpdate(
          { _id: found._id, version: found.version },
          {
            ...update,
            $inc: { version: 1 },
            $set: { ...(update['$set'] as object), updated_at: at },
          },
          { session, returnDocument: 'after' },
        ),
      { collection_by_slug: 'CATALOGUE.SLUG_TAKEN' },
    );
    if (next === null) throw new CatalogueError('CATALOGUE.CHANGED_MEANWHILE');
    const entries = await c.entry
      .find({ collection_id: found._id }, { session })
      .sort({ position: 1 })
      .toArray();
    const ref = toDisplayId('coll', found._id as Id<'coll'>);
    await writeCatalogueEvent(
      db,
      session,
      CollectionChanged.topic,
      CollectionChanged.create({
        aggregateId: ref,
        context: authority.context,
        payload: {
          status: next.status,
          slug: next.slug ?? null,
          listing_refs: entries.map((entry) =>
            toDisplayId('listing', entry.listing_id as Id<'listing'>),
          ),
        },
      }),
      next.version,
    );
    await writeCatalogueAudit(db, session, {
      ...authority,
      entityType: 'collection',
      entityId: ref,
      action,
      change: { kind: 'command' },
    });
  };

  const reread = async (id: string) => {
    const saved = await c.collection.findOne({ _id: id });
    if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
    return view(saved);
  };

  return {
    async listCollections(caller) {
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.view' });
      const found = await c.collection
        .find({ is_synthetic: authority.context.isSynthetic })
        .sort({ created_at: -1, _id: -1 })
        .toArray();
      return Promise.all(found.map(view));
    },

    async createCollection(caller, input) {
      if (!isDisplayId('coll', input.collection))
        throw new CatalogueError('CATALOGUE.BAD_COLLECTION');
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.edit' });
      const id = fromDisplayId('coll', input.collection);
      const earlier = await c.collection.findOne({ _id: id });
      if (earlier !== null) {
        if (earlier.is_synthetic !== authority.context.isSynthetic) {
          throw new CatalogueError('CATALOGUE.CONFLICT');
        }
        return view(earlier);
      }
      const at = now();
      await mongo.transaction(async (session) => {
        await named('collection', () =>
          c.collection.insertOne(
            {
              _id: id,
              status: 'draft',
              version: 1,
              is_synthetic: authority.context.isSynthetic,
              created_by: authority.context.actor,
              created_at: at,
              updated_at: at,
            },
            { session },
          ),
        );
        await writeCatalogueEvent(
          db,
          session,
          CollectionChanged.topic,
          CollectionChanged.create({
            aggregateId: input.collection,
            context: authority.context,
            payload: { status: 'draft', slug: null, listing_refs: [] },
          }),
          1,
        );
        await writeCatalogueAudit(db, session, {
          ...authority,
          entityType: 'collection',
          entityId: input.collection,
          action: 'created',
          change: { kind: 'command' },
        });
      });
      return reread(id);
    },

    async setCollectionListings(caller, input) {
      if (
        input.listings.some((ref) => !isDisplayId('listing', ref)) ||
        new Set(input.listings).size !== input.listings.length
      ) {
        throw new CatalogueError('CATALOGUE.BAD_COLLECTION');
      }
      const { found, authority } = await collectionFor(caller, input.collection, 'catalogue.edit');
      const ids = input.listings.map((ref) => fromDisplayId('listing', ref));
      const known = await c.listing
        .find({ _id: { $in: ids }, is_synthetic: authority.context.isSynthetic })
        .project({ _id: 1 })
        .toArray();
      if (known.length !== ids.length) throw new CatalogueError('CATALOGUE.UNKNOWN_LISTING');
      const at = now();
      await mongo.transaction(async (session) => {
        // The whole order at once: cleared, then written from position one.
        await c.entry.deleteMany({ collection_id: found._id }, { session });
        if (ids.length > 0) {
          await named('collection_entry', () =>
            c.entry.insertMany(
              ids.map((listingId, index) => ({
                _id: newUuidV7(),
                collection_id: found._id,
                listing_id: listingId,
                position: index + 1,
                added_by: authority.context.actor,
                added_at: at,
              })),
              { session },
            ),
          );
        }
        await move(session, found, { $set: {} }, authority, 'listings_set', at);
      });
      return reread(found._id);
    },

    async publishCollection(caller, input) {
      if (!SLUG.test(input.slug)) throw new CatalogueError('CATALOGUE.BAD_SLUG');
      const { found, authority } = await collectionFor(
        caller,
        input.collection,
        'catalogue.publish',
      );
      if (found.slug !== undefined && found.slug !== input.slug) {
        throw new CatalogueError('CATALOGUE.SLUG_DIFFERS');
      }
      if (found.status === 'published') return view(found);
      const at = now();
      await mongo.transaction(async (session) => {
        if (found.slug === undefined) {
          await named(
            'slug_history',
            () =>
              c.slug.insertOne(
                {
                  _id: newUuidV7(),
                  namespace: 'collection',
                  slug: input.slug,
                  subject_id: found._id,
                  issued_by: authority.context.actor,
                  issued_at: at,
                },
                { session },
              ),
            { slug_history_never_reissued: 'CATALOGUE.SLUG_TAKEN' },
          );
        }
        await move(
          session,
          found,
          {
            $set: {
              status: 'published',
              slug: input.slug,
              published_at: at,
              first_published_at: found.first_published_at ?? at,
            },
            $unset: { unpublished_at: '', unpublish_reason_code: '' },
          },
          authority,
          'published',
          at,
        );
      });
      return reread(found._id);
    },

    async unpublishCollection(caller, input) {
      if (!CODE.test(input.reasonCode)) throw new CatalogueError('CATALOGUE.BAD_COLLECTION');
      const { found, authority } = await collectionFor(
        caller,
        input.collection,
        'catalogue.publish',
      );
      if (!codesFor(authority).collection.includes(input.reasonCode)) {
        throw new CatalogueError('CATALOGUE.CODE_UNKNOWN');
      }
      if (found.status === 'unpublished') return view(found);
      if (found.status !== 'published') throw new CatalogueError('CATALOGUE.NOT_PUBLISHED');
      const at = now();
      await mongo.transaction(async (session) => {
        await move(
          session,
          found,
          {
            $set: {
              status: 'unpublished',
              unpublished_at: at,
              unpublish_reason_code: input.reasonCode,
            },
          },
          authority,
          'unpublished',
          at,
        );
      });
      return reread(found._id);
    },
  };
}
