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
  | 'ORDER.UNKNOWN_ORDER'
  /** A piece's fifteen minutes ran out before payment began: place the order again. */
  | 'ORDER.HOLD_ENDED'
  /** Paid, cancelled, or its payment already failed: a new try is a new order. */
  | 'ORDER.NOT_PAYABLE'
  /** The gateway could not be reached, or no gateway is connected: nothing was charged. */
  | 'ORDER.PAYMENT_UNAVAILABLE'
  /** A payment is in flight (UPI waiting on the bank): it cannot be called off yet. */
  | 'ORDER.STILL_PAYING'
  /** The order is past the point this reason may cancel it. */
  | 'ORDER.NOT_CANCELLABLE'
  /** Not one of the buyer's delivered pieces. */
  | 'ORDER.NOT_RETURNABLE'
  /** Seven days have passed since the piece was delivered (F-14). */
  | 'ORDER.RETURN_WINDOW_OVER'
  /** One return for each object. */
  | 'ORDER.RETURN_EXISTS'
  | 'ORDER.UNKNOWN_RETURN'
  | 'ORDER.RETURN_DECIDED'
  /** Natural variation, or a changed mind: declined, never approved (F-14). */
  | 'ORDER.RETURN_NOT_APPROVABLE'
  | 'ORDER.RETURN_NOT_APPROVED';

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
