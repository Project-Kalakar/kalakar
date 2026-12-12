import {
  ROOT_LOCALE,
  type CataloguePageContract,
  type PublicCollection,
  type PublicCraft,
  type PublicListing,
  type PublicView,
  type SlugNamespace,
} from '@kalakar/contracts';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { Db, Filter } from '@kalakar/mongo';
import { collections, type ListingDocument, type TextDocument } from './store.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAMESPACES: readonly SlugNamespace[] = ['craft', 'listing', 'category', 'collection'];
const MOST = 500;

/** Test accounts' subjects are shown only where asked for (decision 0070). */
const shown = (view: PublicView) => (view.includeSynthetic ? {} : { is_synthetic: false });

/**
 * What the buyer site reads without an account (tasks 1.48, 1.52–1.55): only what is published,
 * in the root locale (DM-10 §04, §10), and nothing a buyer is not meant to see: no draft, no
 * review flag, no reason code, no person.
 */
export function cataloguePage(db: Db): CataloguePageContract {
  const c = collections(db);

  /** The published root-locale words of some subjects of one kind, by subject. */
  const wordsOf = async (kind: TextDocument['subject_kind'], ids: readonly string[]) => {
    if (ids.length === 0) return new Map<string, Readonly<Record<string, string>>>();
    const texts = await c.text
      .find({
        subject_kind: kind,
        subject_id: { $in: [...ids] },
        locale: ROOT_LOCALE,
        state: 'published',
      })
      .toArray();
    return new Map(texts.map((text) => [text.subject_id, text.fields]));
  };

  return {
    // DM-10 §05: every slug ever issued leads to its subject for ever; an old one redirects.
    async resolveSlug(namespace, slug) {
      if (!NAMESPACES.includes(namespace) || !SLUG.test(slug)) return null;
      const issued = await c.slug.findOne({ namespace, slug });
      if (issued === null) return null;
      const id = issued.subject_id;
      const subject =
        namespace === 'craft'
          ? await c.craft.findOne({ _id: id })
          : namespace === 'listing'
            ? await c.listing.findOne({ _id: id })
            : namespace === 'collection'
              ? await c.collection.findOne({ _id: id })
              : await c.category.findOne({ _id: id });
      const current = subject?.slug;
      if (current === undefined) return null;
      const prefix = { craft: 'craft', listing: 'listing', collection: 'coll' } as const;
      return {
        namespace,
        subject: namespace === 'category' ? id : toDisplayId(prefix[namespace], id as Id<'craft'>),
        slug,
        currentSlug: current,
        redirect: current !== slug,
      };
    },

    async crafts(view) {
      const crafts = await c.craft.find(shown(view)).limit(MOST).toArray();
      const words = await wordsOf(
        'craft',
        crafts.map(({ _id }) => _id),
      );
      const out: PublicCraft[] = [];
      for (const craft of crafts) {
        const fields = words.get(craft._id);
        const name = fields?.['name'];
        if (fields === undefined || name === undefined) continue;
        out.push({
          craft: toDisplayId('craft', craft._id as Id<'craft'>),
          slug: craft.slug,
          name,
          summary: fields['summary'] ?? null,
          historyMd: fields['history_md'] ?? null,
          techniqueMd: fields['technique_md'] ?? null,
          identificationMd: fields['identification_md'] ?? null,
          giContextMd: fields['gi_context_md'] ?? null,
          careMd: fields['care_md'] ?? null,
          isSynthetic: craft.is_synthetic,
        });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name, 'en-IN'));
    },

    async categories() {
      const categories = await c.category.find({ status: 'active' }).limit(MOST).toArray();
      const words = await wordsOf(
        'category',
        categories.map(({ _id }) => _id),
      );
      return categories
        .flatMap((category) => {
          const name = words.get(category._id)?.['name'];
          return name === undefined ? [] : [{ category: category._id, slug: category.slug, name }];
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'en-IN'));
    },

    async collections(view) {
      const found = await c.collection
        .find({ status: 'published', ...shown(view) })
        .sort({ published_at: -1, _id: -1 })
        .limit(MOST)
        .toArray();
      const ids = found.map(({ _id }) => _id);
      const [words, entries] = await Promise.all([
        wordsOf('collection', ids),
        c.entry
          .find({ collection_id: { $in: ids } })
          .sort({ position: 1 })
          .toArray(),
      ]);
      // Only a published listing of the same kind of account is shown in a collection.
      const listed = new Set(
        (
          await c.listing
            .find({
              _id: { $in: entries.map(({ listing_id }) => listing_id) },
              status: 'published',
              ...shown(view),
            })
            .project<{ _id: string }>({ _id: 1 })
            .toArray()
        ).map(({ _id }) => _id),
      );
      const out: PublicCollection[] = [];
      for (const collection of found) {
        const fields = words.get(collection._id);
        const title = fields?.['title'];
        if (fields === undefined || title === undefined || collection.slug === undefined) continue;
        out.push({
          collection: toDisplayId('coll', collection._id as Id<'coll'>),
          slug: collection.slug,
          title,
          descriptionMd: fields['description_md'] ?? null,
          listings: entries
            .filter(
              (entry) => entry.collection_id === collection._id && listed.has(entry.listing_id),
            )
            .map((entry) => toDisplayId('listing', entry.listing_id as Id<'listing'>)),
          isSynthetic: collection.is_synthetic,
        });
      }
      return out;
    },

    async listings(query, view) {
      const filter: Filter<ListingDocument> = { status: 'published', ...shown(view) };
      if (query.craft !== undefined) {
        if (!isDisplayId('craft', query.craft)) return [];
        filter.craft_id = fromDisplayId('craft', query.craft);
      }
      if (query.artisan !== undefined) {
        if (!isDisplayId('artisan', query.artisan)) return [];
        filter.artisan_id = fromDisplayId('artisan', query.artisan);
      }
      if (query.piece !== undefined) {
        if (!isDisplayId('piece', query.piece)) return [];
        filter.piece_id = fromDisplayId('piece', query.piece);
      }
      if (query.category !== undefined) filter.category_id = query.category;
      if (query.listings !== undefined) {
        const ids = query.listings.filter((ref) => isDisplayId('listing', ref));
        filter._id = { $in: ids.map((ref) => fromDisplayId('listing', ref)) };
      }
      const limit = Math.min(Math.max(Math.trunc(query.limit ?? MOST), 1), MOST);
      const found = await c.listing
        .find(filter)
        .sort({ published_at: -1, _id: -1 })
        .limit(limit)
        .toArray();
      const words = await wordsOf(
        'listing',
        found.map(({ _id }) => _id),
      );
      const out: PublicListing[] = [];
      for (const listing of found) {
        const fields = words.get(listing._id);
        const title = fields?.['title'];
        if (fields === undefined || title === undefined || listing.slug === undefined) continue;
        out.push({
          listing: toDisplayId('listing', listing._id as Id<'listing'>),
          slug: listing.slug,
          piece:
            listing.piece_id === undefined
              ? null
              : toDisplayId('piece', listing.piece_id as Id<'piece'>),
          craft: toDisplayId('craft', listing.craft_id as Id<'craft'>),
          category: listing.category_id,
          artisan: toDisplayId('artisan', listing.artisan_id as Id<'artisan'>),
          title,
          descriptionMd: fields['description_md'] ?? null,
          publishedAt: listing.published_at ?? listing.updated_at,
          isSynthetic: listing.is_synthetic,
        });
      }
      return out;
    },
  };
}
