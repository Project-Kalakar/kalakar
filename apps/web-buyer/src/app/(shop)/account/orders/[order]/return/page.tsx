import type { Metadata } from 'next';
import { ReturnView } from '../../../../../../components/return-view';

export const metadata: Metadata = { title: 'Return a piece' };

/** Account.dc.html?view=return (README §8, 20): one delivered piece back, within its 7 days. */
export default async function Return({ params }: { readonly params: Promise<{ order: string }> }) {
  const { order } = await params;
  return <ReturnView order={order} />;
}
