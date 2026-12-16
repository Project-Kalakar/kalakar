import type { ReactNode } from 'react';
import { BuyerSessionProvider } from '../../components/buyer-session';
import { SiteFooter } from '../../components/site-footer';
import { SiteHeader } from '../../components/site-header';
import { readOrNull } from '../../lib/api';

// Every page reads the BFF as it is asked for: nothing is built ahead of time.
export const dynamic = 'force-dynamic';

/** Every browsing page: the header, the page, the footer (brief, "Shared on every page"). */
export default async function ShopLayout({ children }: { children: ReactNode }) {
  // Without the menu the page still says what went wrong in the design's own words (error.tsx).
  const nav = (await readOrNull('nav', {})) ?? { crafts: [], collections: [], categories: [] };
  return (
    <BuyerSessionProvider>
      <SiteHeader nav={nav} />
      <main>{children}</main>
      <SiteFooter nav={nav} />
    </BuyerSessionProvider>
  );
}
