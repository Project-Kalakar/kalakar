import type { Metadata } from 'next';
import { CheckoutView } from '../../../components/checkout-view';

export const metadata: Metadata = { title: 'Checkout' };

/** Checkout.dc.html (README §8, 16): `/checkout`, read and sent from the browser (decision 0096). */
export default function Checkout() {
  return <CheckoutView />;
}
