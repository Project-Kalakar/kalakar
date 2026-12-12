import type { Metadata } from 'next';
import { ListingView } from '../../../components/listing-view';
import { Reveal } from '../../../components/reveal';
import { read } from '../../../lib/api';

export const metadata: Metadata = { title: 'Found a home' };

/** Listing.dc.html?type=archive (README §8, 06): sold pieces keep their pages. */
export default async function FoundAHome() {
  const page = await read('foundAHome', {});
  return (
    <Reveal>
      <ListingView
        page={page}
        copy={{
          eyebrow: 'Found a home',
          heading: 'Sold. Never forgotten.',
          line: 'Every piece that has sold keeps its page and its whole story. Browse what found a home, then meet the makers working on the next ones.',
          sortNote: 'Most recently sold first',
          emptyTitle: 'Nothing has sold yet.',
          emptyLine: 'The archive fills as pieces find their homes.',
          emptyLinks: [{ label: 'Newest pieces', href: '/search' }],
        }}
      />
    </Reveal>
  );
}
