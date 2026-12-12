import type { CatalogueFeedContract, FeedListing } from '@kalakar/contracts';
import type { Db } from '@kalakar/mongo';
import { collections, type ListingDocument } from './store.js';

const LOCALES = { 'en-IN': 'en_IN', 'hi-IN': 'hi_IN' } as const;

/**
 * What Search reads (task 1.50, DM-15 §12): a published listing's identifiers, its title and
 * description per locale, and every name of its craft. Nothing a buyer is not already shown.
 */
export function catalogueFeed(db: Db): CatalogueFeedContract {
  const c = collections(db);

  const compose = async (listing: ListingDocument): Promise<FeedListing | null> => {
    if (listing.status !== 'published' || listing.slug === undefined) return null;
    const [texts, craftTexts] = await Promise.all([
      c.text
        .find({ subject_kind: 'listing', subject_id: listing._id, state: 'published' })
        .toArray(),
      c.text
        .find({ subject_kind: 'craft', subject_id: listing.craft_id, state: 'published' })
        .toArray(),
    ]);
    const text: Record<'en_IN' | 'hi_IN', FeedListing['text']['en_IN']> = {
      en_IN: null,
      hi_IN: null,
    };
    for (const found of texts) {
      const key = LOCALES[found.locale as keyof typeof LOCALES] as 'en_IN' | 'hi_IN' | undefined;
      const title = found.fields['title'];
      if (key === undefined || title === undefined) continue;
      text[key] = { title, description: found.fields['description_md'] ?? null };
    }
    return {
      listingId: listing._id,
      kind: listing.listing_kind,
      pieceId: listing.piece_id ?? null,
      craftId: listing.craft_id,
      categoryId: listing.category_id,
      artisanId: listing.artisan_id,
      slug: listing.slug,
      text,
      craftNames: craftTexts.flatMap(({ fields }) =>
        fields['name'] === undefined ? [] : [fields['name']],
      ),
      publishedAt: listing.published_at ?? listing.updated_at,
      version: listing.version,
      isSynthetic: listing.is_synthetic,
    };
  };

  return {
    async publishedListing(listingId) {
      const listing = await c.listing.findOne({ _id: listingId });
      return listing === null ? null : compose(listing);
    },
    async publishedListings(after, limit) {
      const found = await c.listing
        .find({ status: 'published', ...(after === null ? {} : { _id: { $gt: after } }) })
        .sort({ _id: 1 })
        .limit(limit)
        .toArray();
      const composed = await Promise.all(found.map(compose));
      return composed.filter((listing): listing is FeedListing => listing !== null);
    },
    async publishedListingIdsOfCraft(craftId) {
      const found = await c.listing
        .find({ craft_id: craftId, status: 'published' })
        .project<{ _id: string }>({ _id: 1 })
        .toArray();
      return found.map(({ _id }) => _id);
    },
  };
}
