import type {
  CourierRoute,
  NextDeparture,
  PiecePromise,
  PieceLocation,
  PromisePath,
} from '@kalakar/contracts';
import { PromiseError } from './errors.js';

/** promise.policy's paths in hours, [earliest, latest] (DM-18 §09; D-26). */
export type Policy = Readonly<Record<PromisePath, readonly [number, number]>>;

const PATHS: readonly PromisePath[] = ['hub_held', 'village_held', 'made_to_order'];

/**
 * The paths of a version's body. DM-18's own check holds the rest of its shape; the figures it ships
 * null (the confirmation SLA, the hub's queue, the confidence method) are not read until they exist.
 */
export function readPolicy(body: unknown): Policy {
  const hours =
    typeof body === 'object' && body !== null && 'path_hours' in body ? body.path_hours : null;
  if (typeof hours !== 'object' || hours === null) throw new PromiseError('PROMISE.NO_POLICY');
  const policy: Partial<Record<PromisePath, readonly [number, number]>> = {};
  for (const path of PATHS) {
    const pair: unknown = (hours as Record<string, unknown>)[path];
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !pair.every((h) => Number.isInteger(h) && (h as number) > 0) ||
      (pair[0] as number) > (pair[1] as number)
    ) {
      throw new PromiseError('PROMISE.NO_POLICY', path);
    }
    policy[path] = [pair[0] as number, pair[1] as number];
  }
  return policy as Policy;
}

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The IST calendar day an instant falls on (India keeps no summer time). */
export function istDay(instant: Date): string {
  return new Date(instant.getTime() + IST_MS).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** `YYYY-MM-DD` orders as text. */
const later = (a: string, b: string): string => (a > b ? a : b);

/**
 * The path a piece takes now. At the hub it takes the hub's, whatever its posture; with its maker,
 * or on a batch towards the hub, the village's, which waits for the next departure (never earlier
 * than it can be); made to order, its own. Anywhere else it cannot be dispatched (decision 0092).
 */
export function pathOf(piece: {
  readonly stockPosture: PromisePath;
  readonly location: PieceLocation;
}): PromisePath {
  if (piece.stockPosture === 'made_to_order') return 'made_to_order';
  if (piece.location === 'at_hub') return 'hub_held';
  if (piece.location === 'with_artisan' || piece.location === 'in_transit_inbound') {
    return piece.stockPosture === 'hub_held' ? 'hub_held' : 'village_held';
  }
  throw new PromiseError('PROMISE.NOT_PROMISABLE', piece.location);
}

/**
 * One piece's dispatch-by day: now plus its path's latest hours, as an IST day; for a village piece
 * no earlier than its cluster's next planned departure (decision 0092). No confirmation SLA or hub
 * queue is added while promise.policy holds them null.
 */
export function piecePromise(
  now: Date,
  policy: Policy,
  piece: string,
  path: PromisePath,
  departure: NextDeparture | null,
): PiecePromise {
  const floor = istDay(new Date(now.getTime() + policy[path][1] * 3_600_000));
  if (path !== 'village_held') return { piece, path, departure: null, dispatchBy: floor };
  if (departure === null) throw new PromiseError('PROMISE.NO_DEPARTURE', piece);
  return { piece, path, departure, dispatchBy: later(floor, departure.date) };
}

/** D-26: several pieces quote the slowest; of two as slow, the first asked for. */
export function slowestOf(pieces: readonly PiecePromise[]): PiecePromise {
  const [first, ...rest] = pieces;
  if (first === undefined) throw new PromiseError('PROMISE.BAD_REQUEST', 'no pieces');
  return rest.reduce((slow, one) => (one.dispatchBy > slow.dispatchBy ? one : slow), first);
}

/**
 * Delivery from the dispatch-by day: the courier is chosen at dispatch, so the range runs from the
 * fastest serviceable courier's least transit to the slowest's most. Null: no courier delivers there.
 */
export function deliveryRange(
  dispatchBy: string,
  routes: readonly CourierRoute[],
): { readonly earliest: string; readonly latest: string } | null {
  const serviceable = routes.filter((route) => route.serviceable);
  if (serviceable.length === 0) return null;
  const least = Math.min(...serviceable.map((route) => route.transitDaysMin));
  const most = Math.max(...serviceable.map((route) => route.transitDaysMax));
  return { earliest: addDays(dispatchBy, least), latest: addDays(dispatchBy, most) };
}
