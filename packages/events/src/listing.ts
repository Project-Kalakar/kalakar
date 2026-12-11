import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-10 §13: the catalogue's own topic. Listings are keyed by `listing_`, crafts by `craft_`,
 * collections by `coll_`. Every payload also carries the aggregate's version, which the MongoDB
 * outbox adds and consumers keep as their high-water mark. No price, no count, no sale (D-05).
 */
export const CATALOGUE_TOPIC = 'kalakar.demand.catalogue.v1';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const listingCode = z.string().regex(/^LISTING\.[A-Z][A-Z_]*$/);

const listing = {
  listing_kind: z.enum(['unique', 'sibling_set']),
  piece_ref: ref('piece').nullable(),
  sibling_set_ref: ref('sibset').nullable(),
  craft_ref: ref('craft'),
  category_id: z.string().refine(isUuidV7),
  slug,
};

/** For SVC-03 (documented → listed) and SVC-06: a listing's page now exists. */
export const ListingPublished = defineEvent({
  topic: CATALOGUE_TOPIC,
  eventType: 'ListingPublished',
  eventVersion: 1,
  aggregateType: 'listing',
  payload: listing,
});

/** For SVC-06: a published listing, its text or its craft changed; with a review flag if raised. */
export const ListingUpdated = defineEvent({
  topic: CATALOGUE_TOPIC,
  eventType: 'ListingUpdated',
  eventVersion: 1,
  aggregateType: 'listing',
  payload: { ...listing, review_reason_code: listingCode.nullable() },
});

/** For SVC-03 (listed → documented) and SVC-06: the page no longer exists, and why. */
export const ListingUnpublished = defineEvent({
  topic: CATALOGUE_TOPIC,
  eventType: 'ListingUnpublished',
  eventVersion: 1,
  aggregateType: 'listing',
  payload: { ...listing, reason_code: listingCode },
});

/** For SVC-06, SVC-12, SVC-02: a craft was created, renamed, re-slugged or its text published. */
export const CraftUpdated = defineEvent({
  topic: CATALOGUE_TOPIC,
  eventType: 'CraftUpdated',
  eventVersion: 1,
  aggregateType: 'craft',
  payload: {
    slug,
    /** The published name in the root locale (en-IN), which every craft carries. */
    root_name: z.string().min(1),
  },
});

/** For SVC-06 and SVC-19: a collection or its entries changed; its listings, in order. */
export const CollectionChanged = defineEvent({
  topic: CATALOGUE_TOPIC,
  eventType: 'CollectionChanged',
  eventVersion: 1,
  aggregateType: 'collection',
  payload: {
    status: z.enum(['draft', 'published', 'unpublished']),
    slug: slug.nullable(),
    listing_refs: z.array(ref('listing')),
  },
});
