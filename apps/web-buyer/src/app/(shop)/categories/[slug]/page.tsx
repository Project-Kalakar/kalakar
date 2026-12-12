import type { Metadata } from 'next';
import { ListingView } from '../../../../components/listing-view';
import { Reveal } from '../../../../components/reveal';
import { read } from '../../../../lib/api';

interface Props {
  params: Promise<{ slug: string }>;
}
const load = async (slug: string) => read('category', { slug }, (moved) => `/categories/${moved}`);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).slug)).title };
}

/** Listing.dc.html?type=category (README §8, 04). A category has no line yet (R-0022). */
export default async function CategoryPage({ params }: Props) {
  const { slug } = await params;
  const [page, nav] = await Promise.all([load(slug), read('nav', {})]);
  return (
    <Reveal>
      <ListingView
        page={page}
        copy={{
          eyebrow: 'Category',
          heading: page.title,
          line: page.line,
          sortNote: 'Newest first',
          emptyTitle: `Nothing in ${page.title} yet.`,
          emptyLine:
            'Makers are at work on the first pieces. Until then, these categories are full of one-of-one work.',
          emptyLinks: nav.categories
            .filter((c) => c.slug !== slug)
            .map((c) => ({ label: c.name, href: `/categories/${c.slug}` })),
        }}
      />
    </Reveal>
  );
}
