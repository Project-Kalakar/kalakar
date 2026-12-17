export type OrderErrorCode =
  /** A request of the wrong shape: the caller's fault, never the buyer's. */
  | 'ORDER.BAD_REQUEST'
  /** An address with a part missing, too long, or a pincode or state code of another shape. */
  | 'ORDER.BAD_ADDRESS'
  /** Not six digits, or one starting with 0. */
  | 'ORDER.BAD_PINCODE'
  | 'ORDER.UNKNOWN_ADDRESS'
  /** The listing is not published, or is not a one-of-one. */
  | 'ORDER.NOT_LISTED'
  /** Held for someone else, sold, or off sale. */
  | 'ORDER.NOT_AVAILABLE'
  | 'ORDER.EMPTY_CART'
  /** A cart holds at most this many pieces. */
  | 'ORDER.TOO_MANY'
  /** A piece with no shop price yet. */
  | 'ORDER.NO_PRICE'
  /** No courier delivers to the address's pincode (F-12): blocked before payment. */
  | 'ORDER.UNSERVICEABLE'
  /** The cart was checked out, or changed, while this checkout ran. */
  | 'ORDER.CART_CHANGED'
  | 'ORDER.UNKNOWN_ORDER';

/** Names the rule, never a value. */
export class OrderError extends Error {
  override readonly name = 'OrderError';
  constructor(
    readonly code: OrderErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
