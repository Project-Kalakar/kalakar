import { ROOT_LOCALE, type CatalogueContract, type ListingView } from '@kalakar/contracts';
import { ListingPublished, ListingUnpublished } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import type { ClientSession } from '@kalakar/mongo';
import { authorise, type Authority } from '@kalakar/permissions';
import { CatalogueError } from '../domain/errors.js';
import {
  collections,
  listingPayload,
  named,
  writeCatalogueAudit,
  writeCatalogueEvent,
  type CatalogueDeps,
  type ListingDocument,
} from './store.js';
import { codesFor } from './taxonomy.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODE = /^[A-Z]+\.[A-Z][A-Z_]*$/;

export function listingOut(listing: ListingDocument): ListingView {
  return {
    listing: toDisplayId('listing', listing._id as Id<'listing'>),
    kind: listing.listing_kind,
    piece:
      listing.piece_id === undefined ? null : toDisplayId('piece', listing.piece_id as Id<'piece'>),
    craft: toDisplayId('craft', listing.craft_id as Id<'craft'>),
    category: listing.category_id,
    artisan: toDisplayId('artisan', listing.artisan_id as Id<'artisan'>),
    slug: listing.slug ?? null,
    status: listing.status,
    publishedAt: listing.published_at ?? null,
    unpublishReasonCode: listing.unpublish_reason_code ?? null,
    reviewReasonCode: listing.review_reason_code ?? null,
    version: listing.version,
  };
}

/**
 * published → unpublished, with a `LISTING.` reason, inside the caller's transaction (DM-10 §09). A
 * person does it under catalogue.publish; a consumer does it mechanically with one of §09's codes.
 */
export async function unpublishWithin(
  deps: CatalogueDeps,
  session: ClientSession,
  listing: ListingDocument,
  reasonCode: string,
  authority: Authority,
  at: Date,
): Promise<boolean> {
  const db = deps.mongo.db;
  const next = await named('listing', () =>
    collections(db).listing.findOneAndUpdate(
      { _id: listing._id, status: 'published', version: listing.version },
      {
        $set: {
          status: 'unpublished',
          unpublished_at: at,
          unpublish_reason_code: reasonCode,
          updated_at: at,
        },
        $inc: { version: 1 },
      },
      { session, returnDocument: 'after' },
    ),
  );
  if (next === null) return false;
  await writeCatalogueEvent(
    db,
    session,
    ListingUnpublished.topic,
    ListingUnpublished.create({
      aggregateId: toDisplayId('listing', listing._id as Id<'listing'>),
      context: authority.context,
      payload: { ...listingPayload(next), reason_code: reasonCode },
    }),
    next.version,
  );
  await writeCatalogueAudit(db, session, {
    ...authority,
    entityType: 'listing',
    entityId: toDisplayId('listing', listing._id as Id<'listing'>),
    action: 'unpublished',
    change: {
      kind: 'update',
      before: { status: 'published', unpublish_reason_code: null },
      after: { status: 'unpublished', unpublish_reason_code: reasonCode },
    },
  });
  return true;
}

/**
 * Listings (task 1.46, DM-10 §09): the page about one of Piece's objects, in the unique shape (sibling
 * sets come in stage 5). A listing holds no price, no count and no sale; its status says only whether
 * the page exists. It is published only when Piece reports the piece documented with its reference,
 * its approved photograph and its price, since Piece then lists it on hearing ListingPublished.
 */
export function listings(
  deps: CatalogueDeps,
): Pick<
  CatalogueContract,
  'listListings' | 'createListing' | 'publishListing' | 'unpublishListing'
> {
  const { mongo } = deps;
  const db = mongo.db;
  const c = collections(db);
  const now = deps.now ?? (() => new Date());

  const listingFor = async (ref: string, authority: Authority) => {
    if (!isDisplayId('listing', ref)) throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    const listing = await c.listing.findOne({ _id: fromDisplayId('listing', ref) });
    if (listing?.is_synthetic !== authority.context.isSynthetic) {
      throw new CatalogueError('CATALOGUE.UNKNOWN_SUBJECT');
    }
    return listing;
  };

  return {
    async listListings(caller) {
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.view' });
      const found = await c.listing
        .find({ is_synthetic: authority.context.isSynthetic })
        .sort({ created_at: -1, _id: -1 })
        .toArray();
      return found.map(listingOut);
    },

    async createListing(caller, input) {
      if (
        !isDisplayId('listing', input.listing) ||
        !isDisplayId('piece', input.piece) ||
        !isUuidV7(input.category)
      ) {
        throw new CatalogueError('CATALOGUE.BAD_LISTING');
      }
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.edit' });
      const id = fromDisplayId('listing', input.listing);
      const pieceId = fromDisplayId('piece', input.piece);
      const earlier = await c.listing.findOne({ _id: id });
      if (earlier !== null) {
        if (
          earlier.piece_id !== pieceId ||
          earlier.category_id !== input.category ||
          earlier.is_synthetic !== authority.context.isSynthetic
        ) {
          throw new CatalogueError('CATALOGUE.CONFLICT');
        }
        return listingOut(earlier);
      }
      // The piece as Piece holds it: its craft and maker are copied, and never change there.
      const piece = await deps.pieces().viewPiece(caller, input.piece);
      const craftId = fromDisplayId('craft', piece.craft);
      const craft = await c.craft.findOne({ _id: craftId });
      if (craft?.is_synthetic !== authority.context.isSynthetic) {
        throw new CatalogueError('CATALOGUE.UNKNOWN_CRAFT');
      }
      const category = await c.category.findOne({ _id: input.category });
      if (category?.status !== 'active') throw new CatalogueError('CATALOGUE.UNKNOWN_CATEGORY');
      const at = now();
      await mongo.transaction(async (session) => {
        await named(
          'listing',
          () =>
            c.listing.insertOne(
              {
                _id: id,
                listing_kind: 'unique',
                piece_id: pieceId,
                craft_id: craftId,
                category_id: input.category,
                artisan_id: fromDisplayId('artisan', piece.artisan),
                status: 'draft',
                version: 1,
                is_synthetic: authority.context.isSynthetic,
                created_by: authority.context.actor,
                created_at: at,
                updated_at: at,
              },
              { session },
            ),
          { listing_one_per_piece: 'CATALOGUE.PIECE_HAS_LISTING' },
        );
        await writeCatalogueAudit(db, session, {
          ...authority,
          entityType: 'listing',
          entityId: input.listing,
          action: 'created',
          change: { kind: 'command' },
        });
      });
      const saved = await c.listing.findOne({ _id: id });
      if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return listingOut(saved);
    },

    async publishListing(caller, input) {
      if (!SLUG.test(input.slug)) throw new CatalogueError('CATALOGUE.BAD_SLUG');
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.publish' });
      const listing = await listingFor(input.listing, authority);
      if (listing.slug !== undefined && listing.slug !== input.slug) {
        throw new CatalogueError('CATALOGUE.SLUG_DIFFERS');
      }
      if (listing.status === 'published') return listingOut(listing);
      // DM-10 §09's guard, read from Piece: documented or returned, and everything a buyer is shown.
      const piece = await deps
        .pieces()
        .viewPiece(caller, toDisplayId('piece', listing.piece_id as Id<'piece'>));
      const missing = [
        ...(['documented', 'returned'].includes(piece.state) ? [] : [`state ${piece.state}`]),
        ...(piece.verificationRef === null ? ['verification reference'] : []),
        ...(piece.primaryAsset === null ? ['approved photograph'] : []),
        ...(piece.shopPriceMinor === null ? ['price'] : []),
      ];
      if (missing.length > 0) throw new CatalogueError('CATALOGUE.PIECE_NOT_READY', missing);
      const title = await c.text.findOne({
        subject_kind: 'listing',
        subject_id: listing._id,
        locale: ROOT_LOCALE,
        state: 'published',
      });
      if (title === null) throw new CatalogueError('CATALOGUE.NO_ROOT_TEXT');
      const at = now();
      await mongo.transaction(async (session) => {
        if (listing.slug === undefined) {
          await named(
            'slug_history',
            () =>
              c.slug.insertOne(
                {
                  _id: newUuidV7(),
                  namespace: 'listing',
                  slug: input.slug,
                  subject_id: listing._id,
                  issued_by: authority.context.actor,
                  issued_at: at,
                },
                { session },
              ),
            { slug_history_never_reissued: 'CATALOGUE.SLUG_TAKEN' },
          );
        }
        const next = await named(
          'listing',
          () =>
            c.listing.findOneAndUpdate(
              { _id: listing._id, version: listing.version, status: listing.status },
              {
                $set: {
                  status: 'published',
                  slug: input.slug,
                  published_at: at,
                  first_published_at: listing.first_published_at ?? at,
                  updated_at: at,
                },
                $unset: { unpublished_at: '', unpublish_reason_code: '' },
                $inc: { version: 1 },
              },
              { session, returnDocument: 'after' },
            ),
          { listing_by_slug: 'CATALOGUE.SLUG_TAKEN' },
        );
        if (next === null) throw new CatalogueError('CATALOGUE.CHANGED_MEANWHILE');
        await writeCatalogueEvent(
          db,
          session,
          ListingPublished.topic,
          ListingPublished.create({
            aggregateId: input.listing,
            context: authority.context,
            payload: listingPayload(next),
          }),
          next.version,
        );
        await writeCatalogueAudit(db, session, {
          ...authority,
          entityType: 'listing',
          entityId: input.listing,
          action: 'published',
          change: {
            kind: 'update',
            before: { status: listing.status },
            after: { status: 'published' },
          },
        });
      });
      const saved = await c.listing.findOne({ _id: listing._id });
      if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return listingOut(saved);
    },

    async unpublishListing(caller, input) {
      if (!CODE.test(input.reasonCode)) throw new CatalogueError('CATALOGUE.BAD_LISTING');
      const authority = await authorise(deps.access(), { caller, permission: 'catalogue.publish' });
      if (!codesFor(authority).listing.includes(input.reasonCode)) {
        throw new CatalogueError('CATALOGUE.CODE_UNKNOWN');
      }
      const listing = await listingFor(input.listing, authority);
      if (listing.status !== 'published') {
        if (listing.status === 'unpublished') return listingOut(listing);
        throw new CatalogueError('CATALOGUE.NOT_PUBLISHED');
      }
      await mongo.transaction(async (session) => {
        if (!(await unpublishWithin(deps, session, listing, input.reasonCode, authority, now()))) {
          throw new CatalogueError('CATALOGUE.CHANGED_MEANWHILE');
        }
      });
      const saved = await c.listing.findOne({ _id: listing._id });
      if (saved === null) throw new CatalogueError('CATALOGUE.NOT_SAVED');
      return listingOut(saved);
    },
  };
}
