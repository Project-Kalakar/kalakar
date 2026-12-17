import type { Metadata } from 'next';
import { BagView } from '../../../components/bag-view';

export const metadata: Metadata = { title: 'Your bag' };

/** Cart.dc.html (README §8, 15): `/bag`. Everything on it is the buyer's own, read in the browser. */
export default function Bag() {
  return <BagView />;
}
