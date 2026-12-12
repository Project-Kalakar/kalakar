import type { Metadata } from 'next';
import { ListingView } from '../../../../components/listing-view';
import { Reveal } from '../../../../components/reveal';
import { read } from '../../../../lib/api';

interface Props {
  params: Promise<{ slug: string }>;
}
const load = async (slug: string) =>
  read('collection', { slug }, (moved) => `/collections/${moved}`);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).slug)).title };
}

/** Listing.dc.html?type=collection (README §8, 05): in the editor's order, with a banner. */
export default async function CollectionPage({ params }: Props) {
  const { slug } = await params;
  const [page, nav] = await Promise.all([load(slug), read('nav', {})]);
  return (
    <Reveal>
      <ListingView
        page={page}
        copy={{
          eyebrow: 'Collection · Edited by Kalakar',
          heading: page.title,
          line: page.line,
          sortNote: 'In the editor’s order',
          emptyTitle: 'The editor is still choosing.',
          emptyLine: 'This collection opens soon. In the meantime, the others are ready.',
          emptyLinks: nav.collections
            .filter((c) => c.slug !== slug)
            .map((c) => ({ label: c.title, href: `/collections/${c.slug}` })),
        }}
      />
    </Reveal>
  );
}
