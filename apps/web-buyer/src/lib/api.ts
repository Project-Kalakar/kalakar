import {
  BUYER_PREFIX,
  buyerMoved,
  buyerOperations,
  type BuyerOperation,
  type BuyerOutput,
  type BuyerQuery,
} from '@kalakar/contracts/buyer';
import { notFound, permanentRedirect } from 'next/navigation';

/** Where the BFF answers: the seed host's HTTP address, on the server only. */
const origin = () => process.env['BUYER_API_ORIGIN'] ?? 'http://127.0.0.1:3000';

export class BuyerApiError extends Error {
  constructor(readonly status: number) {
    super(`The buyer API answered ${String(status)}`);
  }
}

/**
 * One read from the buyer BFF, checked against its wire form. A page that is not there is a 404;
 * one found under an old address is a permanent redirect to `moved(slug)` (DM-10 §05).
 */
export async function read<K extends BuyerOperation>(
  operation: K,
  query: BuyerQuery<K>,
  moved?: (slug: string) => string,
): Promise<BuyerOutput<K>> {
  const definition = buyerOperations[operation];
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query as Record<string, string | undefined>)) {
    if (value !== undefined && value !== '') params.set(key, value);
  }
  const search = params.size === 0 ? '' : `?${params.toString()}`;
  const response = await fetch(`${origin()}${BUYER_PREFIX}${definition.path}${search}`, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  if (response.status === 404) notFound();
  if (!response.ok) throw new BuyerApiError(response.status);
  const body: unknown = await response.json();
  const relocated = buyerMoved.safeParse(body);
  if (relocated.success && moved !== undefined) permanentRedirect(moved(relocated.data.moved));
  return definition.output.parse(body) as BuyerOutput<K>;
}

/** A read that answers null rather than a 404 page, for a part of a page that may be missing. */
export async function readOrNull<K extends BuyerOperation>(
  operation: K,
  query: BuyerQuery<K>,
): Promise<BuyerOutput<K> | null> {
  const definition = buyerOperations[operation];
  const params = new URLSearchParams(query as Record<string, string>);
  const search = params.size === 0 ? '' : `?${params.toString()}`;
  // Unreachable, refused or not as agreed: the page does without it.
  const response = await fetch(`${origin()}${BUYER_PREFIX}${definition.path}${search}`, {
    headers: { accept: 'application/json' },
    cache: 'no-store',
  }).catch(() => null);
  if (!response?.ok) return null;
  const parsed = definition.output.safeParse(await response.json().catch(() => null));
  return parsed.success ? (parsed.data as BuyerOutput<K>) : null;
}
