import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { contract } from './registry.js';

/** DM-10 §04: the root locale every published subject carries text in, and the second. */
export const ROOT_LOCALE = 'en-IN';
export const CATALOGUE_LOCALES = ['en-IN', 'hi-IN'] as const;
export type CatalogueLocale = (typeof CATALOGUE_LOCALES)[number];

/** DM-10 §10: which words each kind of subject may carry; the first is required. */
export const TEXT_FIELDS = {
  craft: [
    'name',
    'summary',
    'history_md',
    'technique_md',
    'identification_md',
    'gi_context_md',
    'care_md',
    'seo_title',
    'seo_description',
  ],
  listing: ['title', 'description_md', 'seo_title', 'seo_description'],
  category: ['name', 'seo_title', 'seo_description'],
  collection: ['title', 'description_md', 'seo_title', 'seo_description'],
} as const;
export type TextKind = keyof typeof TEXT_FIELDS;

/**
 * DM-10 §15 item 2: no `LISTING.`, `CATEGORY.` or `COLLECTION.` code is written for an editor's
 * decision, so these are empty (decision 0067), and test accounts get labelled synthetic ones. The
 * five codes a consumer writes mechanically are DM-10 §09's own.
 */
export const LISTING_UNPUBLISH_REASONS: readonly string[] = [];
export const CATEGORY_RETIREMENT_REASONS: readonly string[] = [];
export const COLLECTION_UNPUBLISH_REASONS: readonly string[] = [];
export const SYNTHETIC_CATALOGUE_CODES = {
  listing: ['LISTING.SYNTHETIC_REASON'],
  category: ['CATEGORY.SYNTHETIC_REASON'],
  collection: ['COLLECTION.SYNTHETIC_REASON'],
} as const;
/** DM-10 §09: what a consumer writes, mechanically. */
export const LISTING_CONSUMER_CODES = [
  'LISTING.PIECE_RETIRED',
  'LISTING.PIECE_REJECTED',
  'LISTING.PIECE_WRITTEN_OFF',
  'LISTING.MAKER_CONSENT_WITHDRAWN',
  'LISTING.CRAFT_RESTRUCTURED',
] as const;

export interface CraftView {
  readonly craft: string;
  readonly slug: string;
  /** The published name in the root locale. */
  readonly name: string | null;
  readonly version: number;
  readonly createdAt: Date;
}

export interface CategoryView {
  readonly category: string;
  readonly slug: string;
  readonly name: string | null;
  readonly status: 'active' | 'retired';
  readonly retiredReasonCode: string | null;
}

export interface TextView {
  readonly kind: TextKind;
  readonly subject: string;
  readonly locale: string;
  readonly state: 'draft' | 'published';
  readonly fields: Readonly<Record<string, string>>;
  readonly version: number;
  readonly updatedAt: Date;
}

export type ListingStatus = 'draft' | 'published' | 'unpublished';

export interface ListingView {
  readonly listing: string;
  readonly kind: 'unique' | 'sibling_set';
  readonly piece: string | null;
  readonly craft: string;
  readonly category: string;
  readonly artisan: string;
  readonly slug: string | null;
  readonly status: ListingStatus;
  readonly publishedAt: Date | null;
  readonly unpublishReasonCode: string | null;
  readonly reviewReasonCode: string | null;
  readonly version: number;
}

export interface CollectionView {
  readonly collection: string;
  readonly slug: string | null;
  readonly status: ListingStatus;
  readonly listings: readonly string[];
  readonly version: number;
}

export interface CatalogueCodes {
  readonly listing: readonly string[];
  readonly category: readonly string[];
  readonly collection: readonly string[];
  readonly synthetic: boolean;
}

export type SlugNamespace = 'craft' | 'listing' | 'category' | 'collection';

/** Where an old or current URL leads (DM-10 §05): its subject, and a redirect when it moved. */
export interface SlugResolution {
  readonly namespace: SlugNamespace;
  readonly subject: string;
  readonly slug: string;
  readonly currentSlug: string;
  readonly redirect: boolean;
}

/** SVC-05, Catalogue (DM-10): what staff read and do. */
export interface CatalogueContract {
  /** Address history and titles, limited to subjects the caller may see. */
  readonly directory: (caller: Caller) => Promise<readonly CatalogueEntry[]>;
  readonly listCrafts: (caller: Caller) => Promise<readonly CraftView[]>;
  /** A craft under the ID other records already cite, made by the caller (`craft_…`). */
  readonly createCraft: (
    caller: Caller,
    input: { readonly craft: string; readonly slug: string; readonly name: string },
  ) => Promise<CraftView>;
  readonly listCategories: (caller: Caller) => Promise<readonly CategoryView[]>;
  readonly createCategory: (
    caller: Caller,
    input: { readonly category: string; readonly slug: string; readonly name: string },
  ) => Promise<CategoryView>;
  readonly retireCategory: (
    caller: Caller,
    input: { readonly category: string; readonly reasonCode: string },
  ) => Promise<CategoryView>;
  /** A new slug for a craft, category, listing or collection; the old one redirects for ever. */
  readonly changeSlug: (
    caller: Caller,
    input: { readonly namespace: SlugNamespace; readonly subject: string; readonly slug: string },
  ) => Promise<void>;
  readonly texts: (
    caller: Caller,
    input: { readonly kind: TextKind; readonly subject: string },
  ) => Promise<readonly TextView[]>;
  /** A draft in one locale: the root locale's under content.edit, others' under translation.edit. */
  readonly saveText: (
    caller: Caller,
    input: {
      readonly kind: TextKind;
      readonly subject: string;
      readonly locale: string;
      readonly fields: Readonly<Record<string, string>>;
    },
  ) => Promise<TextView>;
  /** The draft becomes what buyers read (content.publish). */
  readonly publishText: (
    caller: Caller,
    input: { readonly kind: TextKind; readonly subject: string; readonly locale: string },
  ) => Promise<TextView>;
  readonly listListings: (caller: Caller) => Promise<readonly ListingView[]>;
  /** A draft listing of one piece, under the piece's own craft and maker (DM-10 §09). */
  readonly createListing: (
    caller: Caller,
    input: { readonly listing: string; readonly piece: string; readonly category: string },
  ) => Promise<ListingView>;
  readonly publishListing: (
    caller: Caller,
    input: { readonly listing: string; readonly slug: string },
  ) => Promise<ListingView>;
  readonly unpublishListing: (
    caller: Caller,
    input: { readonly listing: string; readonly reasonCode: string },
  ) => Promise<ListingView>;
  readonly listCollections: (caller: Caller) => Promise<readonly CollectionView[]>;
  readonly createCollection: (
    caller: Caller,
    input: { readonly collection: string },
  ) => Promise<CollectionView>;
  /** The collection's listings, in order: the whole list each time. */
  readonly setCollectionListings: (
    caller: Caller,
    input: { readonly collection: string; readonly listings: readonly string[] },
  ) => Promise<CollectionView>;
  readonly publishCollection: (
    caller: Caller,
    input: { readonly collection: string; readonly slug: string },
  ) => Promise<CollectionView>;
  readonly unpublishCollection: (
    caller: Caller,
    input: { readonly collection: string; readonly reasonCode: string },
  ) => Promise<CollectionView>;
  readonly codes: (caller: Caller) => Promise<CatalogueCodes>;
}

export const CATALOGUE_DESK = contract<CatalogueContract>('catalogue.desk');

/**
 * What a public page may show: test accounts' subjects only where asked for (development and
 * tests), never in production (decision 0070).
 */
export interface PublicView {
  readonly includeSynthetic: boolean;
}

/** A craft as buyers read it: its published words in the root locale (DM-10 §10). */
export interface PublicCraft {
  readonly craft: string;
  readonly slug: string;
  readonly name: string;
  readonly summary: string | null;
  readonly historyMd: string | null;
  readonly techniqueMd: string | null;
  readonly identificationMd: string | null;
  readonly giContextMd: string | null;
  readonly careMd: string | null;
  readonly isSynthetic: boolean;
}

export interface PublicCategory {
  readonly category: string;
  readonly slug: string;
  readonly name: string;
}

/** A published collection and its published listings, in the editor's order. */
export interface PublicCollection {
  readonly collection: string;
  readonly slug: string;
  readonly title: string;
  readonly descriptionMd: string | null;
  readonly listings: readonly string[];
  readonly isSynthetic: boolean;
}

/** A published listing with its published words in the root locale. */
export interface PublicListing {
  readonly listing: string;
  readonly slug: string;
  readonly piece: string | null;
  readonly craft: string;
  readonly category: string;
  readonly artisan: string;
  readonly title: string;
  readonly descriptionMd: string | null;
  readonly publishedAt: Date;
  readonly isSynthetic: boolean;
}

/** Which published listings to read; none given means every one. Newest first. */
export interface PublicListingQuery {
  readonly craft?: string;
  readonly category?: string;
  readonly artisan?: string;
  readonly listings?: readonly string[];
  readonly piece?: string;
  readonly limit?: number;
}

/** What the buyer site asks without an account. */
export interface CataloguePageContract {
  /** Null when no subject ever had this slug. */
  readonly resolveSlug: (namespace: SlugNamespace, slug: string) => Promise<SlugResolution | null>;
  /** Every craft with a published name, by name. */
  readonly crafts: (view: PublicView) => Promise<readonly PublicCraft[]>;
  /** Every active category with a published name, by name. */
  readonly categories: () => Promise<readonly PublicCategory[]>;
  /** Every published collection with a published title, newest first. */
  readonly collections: (view: PublicView) => Promise<readonly PublicCollection[]>;
  readonly listings: (
    query: PublicListingQuery,
    view: PublicView,
  ) => Promise<readonly PublicListing[]>;
}

export const CATALOGUE_PAGE = contract<CataloguePageContract>('catalogue.page');

// The console's wire forms.
const instant = z.iso.datetime();
const slugWire = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const code = z.string().regex(/^[A-Z]+\.[A-Z][A-Z_]*$/);
const displayOf = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
export const craftRefWireCatalogue = displayOf('craft');
export const listingRefWire = displayOf('listing');
export const collectionRefWire = displayOf('coll');
const kind = z.enum(['craft', 'listing', 'category', 'collection']);
const status = z.enum(['draft', 'published', 'unpublished']);

const titleRevision = z.strictObject({ version: z.int().positive(), title: z.string() });
export const catalogueEntryWire = z.strictObject({
  kind,
  subject: z.string(),
  slug: slugWire.nullable(),
  published: titleRevision.nullable(),
  draft: titleRevision.nullable(),
  addresses: z.array(z.strictObject({ slug: slugWire, issuedAt: instant })),
});
export type CatalogueEntry = z.infer<typeof catalogueEntryWire>;

export const craftViewWire = z.object({
  craft: craftRefWireCatalogue,
  slug: z.string(),
  name: z.string().nullable(),
  version: z.int(),
  createdAt: instant,
});
export const newCraftWire = z.strictObject({
  craft: craftRefWireCatalogue,
  slug: slugWire,
  name: z.string().trim().min(1).max(200),
});
export const categoryViewWire = z.object({
  category: z.uuidv7(),
  slug: z.string(),
  name: z.string().nullable(),
  status: z.enum(['active', 'retired']),
  retiredReasonCode: z.string().nullable(),
});
export const newCategoryWire = z.strictObject({
  category: z.uuidv7(),
  slug: slugWire,
  name: z.string().trim().min(1).max(200),
});
export const categoryRetirementWire = z.strictObject({ category: z.uuidv7(), reasonCode: code });
export const slugChangeWire = z.strictObject({
  namespace: kind,
  subject: z.string(),
  slug: slugWire,
});
export const textLookupWire = z.strictObject({ kind, subject: z.string() });
export const textViewWire = z.object({
  kind,
  subject: z.string(),
  locale: z.string(),
  state: z.enum(['draft', 'published']),
  fields: z.record(z.string(), z.string()),
  version: z.int(),
  updatedAt: instant,
});
export const textDraftWire = z.strictObject({
  kind,
  subject: z.string(),
  locale: z.enum(CATALOGUE_LOCALES),
  fields: z.record(z.string(), z.string().max(20_000)),
});
export const textPublicationWire = z.strictObject({
  kind,
  subject: z.string(),
  locale: z.enum(CATALOGUE_LOCALES),
});
export const listingViewWire = z.object({
  listing: listingRefWire,
  kind: z.enum(['unique', 'sibling_set']),
  piece: z.string().nullable(),
  craft: z.string(),
  category: z.uuidv7(),
  artisan: z.string(),
  slug: z.string().nullable(),
  status,
  publishedAt: instant.nullable(),
  unpublishReasonCode: z.string().nullable(),
  reviewReasonCode: z.string().nullable(),
  version: z.int(),
});
export const newListingWire = z.strictObject({
  listing: listingRefWire,
  piece: z.string().regex(/^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  category: z.uuidv7(),
});
export const listingPublicationWire = z.strictObject({ listing: listingRefWire, slug: slugWire });
export const listingUnpublicationWire = z.strictObject({
  listing: listingRefWire,
  reasonCode: code,
});
export const collectionViewWire = z.object({
  collection: collectionRefWire,
  slug: z.string().nullable(),
  status,
  listings: z.array(listingRefWire),
  version: z.int(),
});
export const newCollectionWire = z.strictObject({ collection: collectionRefWire });
export const collectionListingsWire = z.strictObject({
  collection: collectionRefWire,
  listings: z.array(listingRefWire).max(500),
});
export const collectionPublicationWire = z.strictObject({
  collection: collectionRefWire,
  slug: slugWire,
});
export const collectionUnpublicationWire = z.strictObject({
  collection: collectionRefWire,
  reasonCode: code,
});
export const catalogueCodesWire = z.object({
  listing: z.array(z.string()),
  category: z.array(z.string()),
  collection: z.array(z.string()),
  synthetic: z.boolean(),
});
