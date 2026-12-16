import { contract } from './registry.js';

/** D-26's three paths. */
export type PromisePath = 'hub_held' | 'village_held' | 'made_to_order';

/** A cluster's next planned departure (DM-08 T-08.03): closures have already taken theirs away. */
export interface NextDeparture {
  /** The departure slot's UUID. */
  readonly departure: string;
  /** Its IST calendar day, `YYYY-MM-DD`. */
  readonly date: string;
}

/** One courier's answer for a pincode in the local master (DM-08 T-08.10). */
export interface CourierRoute {
  readonly courierId: string;
  readonly serviceable: boolean;
  readonly transitDaysMin: number;
  readonly transitDaysMax: number;
}

/** A pincode as the local master has it, and the sync that master is. */
export interface PincodeServiceability {
  /** The latest completed sync: what DM-12's promise names. */
  readonly sync: string;
  /** Active couriers only; empty when none lists the pincode. */
  readonly routes: readonly CourierRoute[];
}

/**
 * SVC-11's answers to ENG-04 (DM-18 §09: read by command at the moment of computation, never
 * mirrored).
 */
export interface PromiseInputsContract {
  /** The first planned departure on or after the day, or null when none is planned. */
  readonly nextDeparture: (clusterId: string, onOrAfter: string) => Promise<NextDeparture | null>;
  /** Null when no master was ever synced (decision 0090): nothing can be promised then. */
  readonly serviceability: (pincode: string) => Promise<PincodeServiceability | null>;
}

export const PROMISE_INPUTS = contract<PromiseInputsContract>('logistics.promiseInputs');

/**
 * Why a promise is asked for (DM-18 §09): a product page's lookup is not recorded and is computed
 * again at checkout; a checkout's and a revision's are recorded, because a buyer relies on them.
 */
export type PromiseContext =
  | { readonly kind: 'lookup' }
  | { readonly kind: 'checkout' }
  | { readonly kind: 'revision'; readonly order: string };

export interface PromiseRequest {
  /** `piece_…`, each once. */
  readonly pieces: readonly string[];
  /** Six digits, the first not 0. */
  readonly pincode: string;
  readonly context: PromiseContext;
  /** `req_…` */
  readonly correlationId: string;
  readonly isSynthetic: boolean;
}

/** One piece's own date, and what it waited for. */
export interface PiecePromise {
  readonly piece: string;
  /** The path the piece takes now: one already at the hub takes the hub's. */
  readonly path: PromisePath;
  /** The departure a piece with its maker waits for; null on the other paths. */
  readonly departure: NextDeparture | null;
  /** `YYYY-MM-DD`, IST. */
  readonly dispatchBy: string;
}

interface Pinned {
  /** The computation's UUID, null for a lookup, which is not recorded. */
  readonly computation: string | null;
  readonly sync: string;
  /** `promise.policy@1`: what DM-12 stores. */
  readonly rule: string;
  readonly ruleVersionId: string;
}

export type DeliveryPromise =
  | (Pinned & {
      readonly outcome: 'promised';
      readonly dispatchBy: string;
      readonly deliveryEarliest: string;
      readonly deliveryLatest: string;
      /** D-26: the slowest piece is the one quoted. */
      readonly slowestPiece: string;
      /** The fourth confidence (DM-18 §09): null, not assessed, while the policy has no method. */
      readonly confidenceBp: number | null;
      readonly pieces: readonly PiecePromise[];
    })
  | (Pinned & { readonly outcome: 'unserviceable' });

/** ENG-04, the delivery promise (DM-18 §09; task 3.21). */
export interface DeliveryPromiseContract {
  readonly promise: (request: PromiseRequest) => Promise<DeliveryPromise>;
}

export const DELIVERY_PROMISE = contract<DeliveryPromiseContract>('eng-promise.promise');
