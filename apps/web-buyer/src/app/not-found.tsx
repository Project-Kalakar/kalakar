import { NotFoundView } from '../components/not-found-view';
import { SiteFooter } from '../components/site-footer';
import { SiteHeader } from '../components/site-header';
import { readOrNull } from '../lib/api';

export const dynamic = 'force-dynamic';

/** An address no page has, outside the shop's own routes. */
export default async function NotFound() {
  const nav = (await readOrNull('nav', {})) ?? { crafts: [], collections: [], categories: [] };
  return (
    <>
      <SiteHeader nav={nav} />
      <main>
        <NotFoundView />
      </main>
      <SiteFooter nav={nav} />
    </>
  );
}
