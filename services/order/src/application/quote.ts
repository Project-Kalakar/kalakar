import type { QuoteView } from '@kalakar/contracts';
import { OrderError } from '../domain/errors.js';
import { longDay, promiseText } from '../domain/promise-text.js';
import { listedPiece } from './carts.js';
import { MOST_LINES, type OrderDeps } from './deps.js';

/** What ENG-04 says when it cannot promise yet: no pincode master, no departure, no path. */
const CANNOT_SAY = new Set(['PROMISE.NO_SYNC', 'PROMISE.NO_DEPARTURE', 'PROMISE.NOT_PROMISABLE']);
const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

/**
 * A pincode check on the bag or a piece's page (DM-18 §09's lookup): nothing is recorded and the
 * checkout asks again. Its words are the checkout's own (decision 0093). Anyone may ask; a listing
 * of a test account is quoted only to a test view.
 */
export async function quote(
  deps: OrderDeps,
  input: {
    readonly pincode: string;
    readonly listings: readonly string[];
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
): Promise<QuoteView> {
  if (!/^[1-9][0-9]{5}$/.test(input.pincode)) throw new OrderError('ORDER.BAD_PINCODE');
  if (
    input.listings.length === 0 ||
    input.listings.length > MOST_LINES ||
    new Set(input.listings).size !== input.listings.length
  ) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const listed = await Promise.all(
    input.listings.map((listing) => listedPiece(deps, listing, input.isSynthetic)),
  );
  let promise;
  try {
    promise = await deps.promise().promise({
      pieces: listed.map(({ piece }) => piece),
      pincode: input.pincode,
      context: { kind: 'lookup' },
      correlationId: input.correlationId,
      isSynthetic: input.isSynthetic,
    });
  } catch (error) {
    if (CANNOT_SAY.has(codeOf(error) ?? '')) return { outcome: 'unknown' };
    throw error;
  }
  if (promise.outcome !== 'promised') return { outcome: 'unserviceable' };
  const byPiece = new Map(promise.pieces.map((one) => [one.piece, one]));
  return {
    outcome: 'promised',
    text: promiseText(promise),
    deliveryEarliest: promise.deliveryEarliest,
    deliveryLatest: promise.deliveryLatest,
    pieces: listed.map(({ listing, piece }) => {
      const own = byPiece.get(piece);
      return {
        listing,
        piece,
        text: own === undefined ? null : `Dispatched by ${longDay(own.dispatchBy)}.`,
      };
    }),
  };
}
