import { auditRecorded, type AuditEntry } from '@kalakar/audit';
import type { PieceContract } from '@kalakar/contracts';
import type { EnvelopeDraft, Topic } from '@kalakar/events';
import { toDisplayId, type Id } from '@kalakar/ids';
import { refusalOf, type ClientSession, type Db, type ServiceMongo } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import { CatalogueError } from '../domain/errors.js';
import { CLAUSES } from '../infrastructure/clauses.js';

export const SERVICE = 'SVC-05';

export interface CatalogueDeps {
  readonly mongo: ServiceMongo;
  readonly access: () => AccessContract;
  readonly pieces: () => PieceContract;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export interface CraftDocument {
  _id: string;
  slug: string;
  version: number;
  is_synthetic: boolean;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

export interface CategoryDocument {
  _id: string;
  slug: string;
  status: 'active' | 'retired';
  version: number;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  retired_at?: Date;
  retired_reason_code?: string;
}

export interface ListingDocument {
  _id: string;
  listing_kind: 'unique' | 'sibling_set';
  piece_id?: string;
  sibling_set_id?: string;
  craft_id: string;
  category_id: string;
  artisan_id: string;
  slug?: string;
  status: 'draft' | 'published' | 'unpublished';
  version: number;
  is_synthetic: boolean;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  first_published_at?: Date;
  published_at?: Date;
  unpublished_at?: Date;
  unpublish_reason_code?: string;
  review_reason_code?: string;
  review_raised_at?: Date;
}

export interface CollectionDocument {
  _id: string;
  slug?: string;
  status: 'draft' | 'published' | 'unpublished';
  version: number;
  is_synthetic: boolean;
  created_by: string;
  created_at: Date;
  updated_at: Date;
  first_published_at?: Date;
  published_at?: Date;
  unpublished_at?: Date;
  unpublish_reason_code?: string;
}

export interface EntryDocument {
  _id: string;
  collection_id: string;
  listing_id: string;
  position: number;
  added_by: string;
  added_at: Date;
}

export interface TextDocument {
  _id: string;
  subject_kind: 'craft' | 'listing' | 'category' | 'collection';
  subject_id: string;
  locale: string;
  state: 'draft' | 'published';
  fields: Record<string, string>;
  version: number;
  updated_by: string;
  updated_at: Date;
}

export interface SlugDocument {
  _id: string;
  namespace: 'craft' | 'listing' | 'category' | 'collection';
  slug: string;
  subject_id: string;
  issued_by: string;
  issued_at: Date;
}

export const collections = (db: Db) => ({
  craft: db.collection<CraftDocument>('craft'),
  category: db.collection<CategoryDocument>('category'),
  listing: db.collection<ListingDocument>('listing'),
  collection: db.collection<CollectionDocument>('collection'),
  entry: db.collection<EntryDocument>('collection_entry'),
  text: db.collection<TextDocument>('localised_text'),
  slug: db.collection<SlugDocument>('slug_history'),
});

/** An audit record into this service's outbox, in the transaction that changes the state. */
export function writeCatalogueAudit(
  db: Db,
  session: ClientSession,
  entry: Omit<AuditEntry, 'serviceId'>,
): Promise<void> {
  return writeMongoOutbox(
    db,
    session,
    'kalakar.platform.audit.v1',
    auditRecorded({ ...entry, serviceId: SERVICE }),
    1,
    { instants: 'text' },
  );
}

/** One of this service's events, at the version of the aggregate the same write made. */
export function writeCatalogueEvent(
  db: Db,
  session: ClientSession,
  topic: Topic,
  draft: EnvelopeDraft,
  version: number,
): Promise<void> {
  return writeMongoOutbox(db, session, topic, draft, version, { instants: 'text' });
}

/**
 * Runs one write to `collection`. A refusal by the database becomes the rule that refused it (task
 * 1.49): the validator clause's name, or the unique index's, which the console shows. A unique
 * index a person can meet has its own code. Every other error passes as it is.
 */
export async function named<T>(
  collection: keyof typeof CLAUSES,
  work: () => Promise<T>,
  uniques: Readonly<Record<string, `CATALOGUE.${string}`>> = {},
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const refusal = refusalOf(error, collection, CLAUSES);
    if (refusal === undefined) throw error;
    if (refusal.kind === 'unique') {
      const code = uniques[refusal.index];
      throw new CatalogueError(code ?? 'CATALOGUE.REFUSED', [refusal.index]);
    }
    if (refusal.kind === 'clause') throw new CatalogueError('CATALOGUE.REFUSED', refusal.clauses);
    throw new CatalogueError('CATALOGUE.REFUSED', [`${refusal.collection}: not permitted`]);
  }
}

/** What every listing event says of the listing (DM-10 §13). */
export function listingPayload(listing: ListingDocument) {
  return {
    listing_kind: listing.listing_kind,
    piece_ref:
      listing.piece_id === undefined ? null : toDisplayId('piece', listing.piece_id as Id<'piece'>),
    sibling_set_ref:
      listing.sibling_set_id === undefined
        ? null
        : toDisplayId('sibset', listing.sibling_set_id as Id<'sibset'>),
    craft_ref: toDisplayId('craft', listing.craft_id as Id<'craft'>),
    category_id: listing.category_id,
    slug: listing.slug ?? '',
  };
}
