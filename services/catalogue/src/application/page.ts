import type { CataloguePageContract, SlugNamespace } from '@kalakar/contracts';
import { toDisplayId, type Id } from '@kalakar/ids';
import type { Db } from '@kalakar/mongo';
import { collections } from './store.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const NAMESPACES: readonly SlugNamespace[] = ['craft', 'listing', 'category', 'collection'];

/**
 * DM-10 §05 (task 1.48): every slug ever issued leads to its subject for ever. A slug the subject
 * no longer has answers with its current one and a redirect, so an old link is a 301, never a 404
 * and never somebody else's page.
 */
export function cataloguePage(db: Db): CataloguePageContract {
  const c = collections(db);
  return {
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
  };
}
