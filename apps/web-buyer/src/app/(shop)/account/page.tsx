import type { Metadata } from 'next';
import { AccountView } from '../../../components/account-view';

export const metadata: Metadata = { title: 'Your account' };

/** Account.dc.html (README §8, 18 and 21): `/account`, the buyer's own, read in the browser. */
export default function Account() {
  return <AccountView />;
}
