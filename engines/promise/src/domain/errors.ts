export type PromiseErrorCode =
  /** The request itself is malformed: a fault of the caller's, never a buyer's. */
  | 'PROMISE.BAD_REQUEST'
  /** A pincode is six digits, the first not 0 (DM-00 §05). */
  | 'PROMISE.BAD_PINCODE'
  /** No version of promise.policy in force, or one of another shape. */
  | 'PROMISE.NO_POLICY'
  /** No serviceability master was ever synced (decision 0090): nothing can be promised. */
  | 'PROMISE.NO_SYNC'
  | 'PROMISE.UNKNOWN_PIECE'
  /** A piece with its maker whose cluster has no planned departure. */
  | 'PROMISE.NO_DEPARTURE'
  /** A piece with a courier, a customer, on its way back, or lost: it cannot be dispatched. */
  | 'PROMISE.NOT_PROMISABLE';

/** Names the rule, never a value. */
export class PromiseError extends Error {
  override readonly name = 'PromiseError';
  constructor(
    readonly code: PromiseErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
