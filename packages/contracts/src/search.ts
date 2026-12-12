import { contract } from './registry.js';

/**
 * A published listing as Catalogue gives it to Search (DM-15 §12's listing template): identifiers,
 * its words per locale, and every name its craft carries. No price, no count, no sale, no person.
 */
export interface FeedListing {
  readonly listingId: string;
  readonly kind: 'unique' | 'sibling_set';
  readonly pieceId: string | null;
  readonly craftId: string;
  readonly categoryId: string;
  readonly artisanId: string;
  readonly slug: string;
  readonly text: Readonly<
    Record<
      'en_IN' | 'hi_IN',
      { readonly title: string; readonly description: string | null } | null
    >
  >;
  readonly craftNames: readonly string[];
  readonly publishedAt: Date;
  readonly version: number;
  readonly isSynthetic: boolean;
}

/** What Catalogue lets Search read: one published listing, or every one, a page at a time. */
export interface CatalogueFeedContract {
  /** Null when the listing is not published (or never was). */
  readonly publishedListing: (listingId: string) => Promise<FeedListing | null>;
  readonly publishedListings: (
    after: string | null,
    limit: number,
  ) => Promise<readonly FeedListing[]>;
  /** The published listings under one craft, for when its names change. */
  readonly publishedListingIdsOfCraft: (craftId: string) => Promise<readonly string[]>;
}

export const CATALOGUE_FEED = contract<CatalogueFeedContract>('catalogue.feed');

export interface SearchHit {
  readonly listing: string;
  readonly slug: string;
  readonly title: string;
  readonly craft: string;
  readonly category: string;
  readonly score: number;
}

/** SVC-06 in the seed: a MongoDB text index behind the Search contract (plan §B6, decision 0068). */
export interface SearchContract {
  /** Published listings whose words or craft names match, best first. */
  readonly searchListings: (
    query: string,
    options: { readonly limit: number; readonly includeSynthetic: boolean },
  ) => Promise<readonly SearchHit[]>;
}

export const SEARCH = contract<SearchContract>('search.listings');
