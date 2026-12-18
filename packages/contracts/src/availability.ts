import { contract } from './registry.js';

/** DM-11 §05: a reservation's five states; `requested` is the transaction, never a row. */
export type ReservationState = 'held' | 'payment_pending' | 'confirmed' | 'released' | 'expired';

export interface ReservationView {
  /** `resv_…` */
  readonly reservation: string;
  readonly state: ReservationState;
  readonly origin: 'cart_hold' | 'late_capture_rebind' | 'substitution' | 'corporate_commitment';
  /** SVC-09's cart, a UUID; null on a corporate commitment. */
  readonly cart: string | null;
  /** `piece_…`, in the order they were locked. */
  readonly pieces: readonly string[];
  /** A cart hold's fifteen minutes; no timer once payment has begun. */
  readonly holdExpiresAt: Date | null;
  readonly closeReason: string | null;
  /** `order_…` and `pay_…`, once payment has begun. */
  readonly order?: string | null;
  readonly paymentIntent?: string | null;
  readonly isSynthetic: boolean;
}

/**
 * SVC-08, availability and reservation (DM-11; tasks 3.01 to 3.06, decision 0089). Asked by SVC-09
 * for a cart, after it has checked what its own caller may do: a reservation's actor is the buyer
 * (`user_…`) or Order's own principal for a guest's cart.
 */
export interface AvailabilityContract {
  /** Which of these pieces can be reserved now: listed, current and held by nobody. */
  readonly available: (
    pieces: readonly string[],
    view: { readonly synthetic: boolean },
  ) => Promise<readonly string[]>;
  /** A fifteen-minute hold on one piece for one cart, or a refusal by name. */
  readonly reserve: (input: {
    readonly cart: string;
    readonly piece: string;
    readonly actor: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  }) => Promise<ReservationView>;
  /** Revalidation immediately before payment: from then on no timer applies (D-29). */
  readonly beginPayment: (input: {
    readonly reservation: string;
    readonly cart: string;
    /** `order_…` and `pay_…` */
    readonly order: string;
    readonly paymentIntent: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<ReservationView>;
  /** The buyer took the piece out of the cart while it was held. */
  readonly releaseFromCart: (input: {
    readonly reservation: string;
    readonly cart: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<ReservationView>;
  readonly reservation: (reservation: string) => Promise<ReservationView | null>;
  /** A cart's live reservations: held, or with a payment in flight. */
  readonly heldFor: (cart: string) => Promise<readonly ReservationView[]>;
  /**
   * D-20's merge at sign-in (DM-11 §09): one statement moves every hold of the guest cart that is
   * still in its fifteen minutes to the buyer's cart, recording where it came from. No release, no
   * re-reserve, so no instant in which a piece is free. Returns what moved.
   */
  readonly mergeCarts: (input: {
    readonly guestCart: string;
    readonly intoCart: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<readonly ReservationView[]>;
}

export const AVAILABILITY = contract<AvailabilityContract>('availability.desk');

/** A payment-driven command's caller: ENG-01, or a person under break-glass (DM-11 §09). */
interface Commanded {
  readonly actor: string;
  readonly correlationId: string;
}

/** What a late capture became (D-30, F-16): every piece re-bound, or a refund owed. */
export type LateCaptureOutcome =
  | { readonly kind: 'rebound'; readonly reservations: readonly ReservationView[] }
  /** A piece was taken: none is re-bound, and the money goes back. */
  | { readonly kind: 'refund_required'; readonly takenPiece: string }
  /** Nothing of this payment was released: the capture is an ordinary one, for `confirmPayment`. */
  | { readonly kind: 'not_released' };

/**
 * DM-11 §09: every payment-driven transition is a synchronous command from ENG-01, issued in
 * DM-00 §22's order (availability, then order, then payment), each idempotent by what it cites.
 * SVC-08 never reads the payment topic itself.
 */
export interface AvailabilityPaymentsContract {
  /** The reservations a payment names, in any state. */
  readonly forPayment: (paymentIntent: string) => Promise<readonly ReservationView[]>;
  /** One reservation, with the order and payment it names. */
  readonly reservation: (reservation: string) => Promise<ReservationView | null>;
  /** The capture confirms every reservation still paying; asking again with it changes nothing. */
  readonly confirmPayment: (
    input: Commanded & {
      readonly paymentIntent: string;
      readonly order: string;
      readonly captureEventId: string;
    },
  ) => Promise<readonly ReservationView[]>;
  /** The gateway's terminal answer: every reservation still paying is released, with its class. */
  readonly releasePayment: (
    input: Commanded & {
      readonly paymentIntent: string;
      readonly failureClass:
        | 'user_abandoned'
        | 'user_declined'
        | 'insufficient_funds'
        | 'gateway_error'
        | 'fraud_blocked';
    },
  ) => Promise<readonly ReservationView[]>;
  /**
   * A capture after the payment's reservations were released: all re-bound in one serialisable
   * transaction if every piece is free, otherwise none, and the refund recorded as owed (DM-11 §08).
   * Asking again gives the recorded outcome.
   */
  readonly lateCapture: (
    input: Commanded & {
      readonly paymentIntent: string;
      readonly order: string;
      readonly captureEventId: string;
    },
  ) => Promise<LateCaptureOutcome>;
  /** An order cancelled before fulfilment: its confirmed reservations released (RESV.ORDER_CANCELLED). */
  readonly releaseOrder: (
    input: Commanded & { readonly order: string },
  ) => Promise<readonly ReservationView[]>;
}

export const AVAILABILITY_PAYMENTS =
  contract<AvailabilityPaymentsContract>('availability.payments');

export interface AvailabilityConfidence {
  read(
    piece: string,
    view: { readonly includeSynthetic: boolean },
  ): Promise<'high' | 'moderate' | 'low' | 'lapsed' | null>;
}
export const AVAILABILITY_CONFIDENCE = contract<AvailabilityConfidence>('availability.confidence');
