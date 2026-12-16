export type AvailabilityErrorCode =
  /** No such piece is offered here, or it is the other kind of account's. */
  | 'AVAIL.UNKNOWN_PIECE'
  /** Held by someone else, off sale, or unconfirmed for too long: the truth, never a wait. */
  | 'AVAIL.NOT_AVAILABLE'
  | 'AVAIL.UNKNOWN_RESERVATION'
  /** The reservation is not the cart's that asks. */
  | 'AVAIL.NOT_THE_HOLDER'
  /** The reservation is not held (paying already, or ended). */
  | 'AVAIL.NOT_HELD'
  /** Its fifteen minutes ran out before payment began. */
  | 'AVAIL.HOLD_EXPIRED'
  | 'AVAIL.BAD_ENTRY';

export class AvailabilityError extends Error {
  override readonly name = 'AvailabilityError';
  constructor(
    readonly code: AvailabilityErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
