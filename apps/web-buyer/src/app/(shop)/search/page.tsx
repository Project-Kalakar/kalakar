import type { Metadata } from 'next';
import { ListingView } from '../../../components/listing-view';
import { Reveal } from '../../../components/reveal';
import { read } from '../../../lib/api';

export const metadata: Metadata = { title: 'Search' };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}
const one = (v: string | string[] | undefined) =>
  typeof v === 'string' && v !== '' ? v : undefined;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ARTISAN = /^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** Listing.dc.html?type=search (README §8, 03): plain text for now, makers first, no price filter. */
export default async function SearchPage({ searchParams }: Props) {
  const params = await searchParams;
  const q = (one(params['q']) ?? '').slice(0, 200);
  const craft = one(params['craft']);
  const category = one(params['category']);
  const maker = one(params['maker']);
  const filters = {
    ...(craft !== undefined && SLUG.test(craft) ? { craft } : {}),
    ...(category !== undefined && SLUG.test(category) ? { category } : {}),
    ...(maker !== undefined && ARTISAN.test(maker) ? { maker } : {}),
  };
  const [page, nav] = await Promise.all([read('search', { q, ...filters }), read('nav', {})]);
  return (
    <Reveal>
      <ListingView
        key={`${q}|${JSON.stringify(filters)}`}
        page={page}
        query={q}
        filters={filters}
        copy={{
          eyebrow: q.trim() === '' ? 'Every piece' : 'Search',
          heading: q,
          line: null,
          sortNote: 'Newest first · sold pieces stay listed, at the end',
          emptyTitle: `Nothing matches “${q.trim()}”.`,
          emptyLine:
            'We match plain text for now, so check the spelling or try a craft name. (Spelling variants like “rumaal” for “rumal” come soon.)',
          emptyLinks: nav.crafts
            .slice(0, 6)
            .map((c) => ({ label: c.name, href: `/search?q=${encodeURIComponent(c.name)}` })),
        }}
      />
    </Reveal>
  );
}
