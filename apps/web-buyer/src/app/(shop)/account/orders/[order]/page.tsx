import type { Metadata } from 'next';
import { OrderPage } from '../../../../../components/account-view';

export const metadata: Metadata = { title: 'Your order' };

/** Account.dc.html?view=order (README §8, 19); `?placed=1` straight after checkout (17). */
export default async function Order({
  params,
  searchParams,
}: {
  readonly params: Promise<{ order: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ order }, given] = await Promise.all([params, searchParams]);
  return <OrderPage order={order} placed={given['placed'] === '1'} />;
}
