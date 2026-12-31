import type { Caller } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import { contract } from './registry.js';

/** A delivery address as the buyer types it. Every part but the pincode and state is personal. */
export interface AddressInput {
  readonly label?: 'Home' | 'Office' | null;
  readonly name: Personal;
  readonly line1: Personal;
  readonly line2: Personal | null;
  readonly city: Personal;
  readonly phone: Personal;
  /** Six digits, the first not 0. */
  readonly pincode: string;
  /** The GST state code, `01` to `38` (DM-12 §03). */
  readonly stateCode: string;
}

/** What a saved address says. Shown back only to the buyer whose it is (decision 0101). */
export interface AddressWords {
  readonly name: Personal;
  readonly line1: Personal;
  readonly line2: Personal | null;
  readonly city: Personal;
  readonly phone: Personal;
}

/**
 * A saved address as Order shows it to its buyer: its words are a vault token (0093), read back
 * through the vault as the buyer's own (0101).
 */
export interface AddressView {
  readonly label?: 'Home' | 'Office' | null;
  readonly address: string;
  readonly pincode: string;
  readonly stateCode: string;
  readonly createdAt: Date;
  /** Null where the vault does not give them back: the buyer is erased, or the read refused. */
  readonly words: AddressWords | null;
}

export interface CartLineView {
  readonly piece: string;
  readonly listing: string;
  /** This cart's hold on the piece and when it runs out; null when the cart holds it no longer. */
  readonly reservation: string | null;
  readonly heldUntil: Date | null;
}

export interface CartView {
  /** The cart's UUID; null for a buyer who has none yet. */
  readonly cart: string | null;
  readonly lines: readonly CartLineView[];
}

/** A guest's hold: the guest cart is SVC-08's holds under its own UUID, kept by the browser (0093). */
export interface GuestHold {
  readonly guestCart: string;
  readonly piece: string;
  readonly listing: string;
  readonly reservation: string;
  readonly heldUntil: Date;
}

export type OrderState = 'placed' | 'paid' | 'fulfilling' | 'delivered' | 'closed' | 'cancelled';

export interface PromiseShown {
  readonly dispatchBy: string;
  readonly deliveryEarliest: string;
  readonly deliveryLatest: string;
  /** Exactly what the buyer read (DM-12 §06). */
  readonly displayedText: string;
}

export interface OrderLineView {
  readonly lineNo: number;
  readonly piece: string;
  readonly listing: string;
  readonly unitPriceMinor: string;
}

export interface TimelineView {
  readonly kind: string;
  readonly confidence: 'confirmed' | 'reported' | 'expected';
  readonly occurredAt: Date;
  readonly expectedOn: string | null;
}

export interface OrderView {
  /** `order_…` */
  readonly order: string;
  readonly state: OrderState;
  readonly placedAt: Date;
  readonly payableMinor: string;
  readonly lines: readonly OrderLineView[];
  readonly promise: PromiseShown;
  readonly timeline: readonly TimelineView[];
  readonly cancelReason: string | null;
  /** `pay_…`, once payment has begun; its state is SVC-10's to tell. */
  readonly paymentIntent: string | null;
  /** The buyer's returns of this order's objects (F-14). */
  readonly returns: readonly ReturnView[];
  readonly isSynthetic: boolean;
}

/** F-14's claims (DM-12 §09). Only the first two can be approved. */
export type ReturnClaim =
  'RET.DAMAGED_IN_TRANSIT' | 'RET.MISDESCRIBED' | 'RET.NATURAL_VARIATION' | 'RET.CHANGED_MIND';

export interface ReturnView {
  /** The return request's UUID. */
  readonly request: string;
  readonly piece: string;
  readonly claim: ReturnClaim;
  readonly state: 'requested' | 'approved' | 'declined' | 'received' | 'refunded' | 'closed';
  readonly requestedAt: Date;
  readonly decidedAt: Date | null;
  /** The person's reasoning, kept as F-14's training data; shown to the buyer as the answer. */
  readonly reasoning: string | null;
  readonly receivedAt: Date | null;
  readonly outcome: 'claim_confirmed' | 'claim_not_confirmed' | null;
}

/** A pincode check before checkout (DM-18 §09's lookup): in the checkout's own words. */
export type QuoteView =
  | {
      readonly outcome: 'promised';
      readonly text: string;
      readonly deliveryEarliest: string;
      readonly deliveryLatest: string;
      /** Each listing's own dispatch day; null when ENG-04 named none for its piece. */
      readonly pieces: readonly {
        readonly listing: string;
        readonly piece: string;
        readonly text: string | null;
      }[];
    }
  /** No courier delivers there (F-12). */
  | { readonly outcome: 'unserviceable' }
  /** Nothing can be promised yet: no pincode master, or no departure planned (decision 0090). */
  | { readonly outcome: 'unknown' };

/**
 * SVC-09, Order (DM-12; stage 3, decision 0093): what the buyer site asks. A buyer's call is checked
 * with SVC-01 first; a guest's names only the guest cart the browser keeps.
 */
export interface OrderContract {
  readonly saveAddress: (caller: Caller, input: AddressInput) => Promise<AddressView>;
  readonly addresses: (caller: Caller) => Promise<readonly AddressView[]>;
  readonly retireAddress: (caller: Caller, address: string) => Promise<void>;

  readonly cart: (caller: Caller) => Promise<CartView>;
  /** A listed one-of-one, held for this cart for fifteen minutes. */
  readonly addToCart: (caller: Caller, listing: string) => Promise<CartView>;
  readonly removeFromCart: (caller: Caller, piece: string) => Promise<CartView>;
  /** D-20 at sign-in, once per guest cart: its lines collapse into the buyer's, its holds move. */
  readonly mergeGuestCart: (
    caller: Caller,
    input: { readonly guestCart: string; readonly listings: readonly string[] },
  ) => Promise<CartView>;

  readonly guestAdd: (input: {
    /** Null for a guest's first piece: a guest cart is made. */
    readonly guestCart: string | null;
    readonly listing: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  }) => Promise<GuestHold>;
  readonly guestRemove: (input: {
    readonly guestCart: string;
    readonly piece: string;
    readonly correlationId: string;
  }) => Promise<void>;
  /** The guest's lines as the browser lists them, each checked, with the holds SVC-08 keeps. */
  readonly guestCart: (
    guestCart: string,
    listings: readonly string[],
    view: { readonly isSynthetic: boolean },
  ) => Promise<CartView>;

  /** The cart at this address under ENG-04's checkout promise, every piece held: placed. */
  readonly placeOrder: (caller: Caller, input: { readonly address: string }) => Promise<OrderView>;
  readonly orders: (caller: Caller) => Promise<readonly OrderView[]>;
  readonly order: (caller: Caller, order: string) => Promise<OrderView>;
  /**
   * Payment begins (decision 0097): every hold revalidated and moved to payment, so no timer runs
   * while the buyer pays (D-29), and the page the browser goes to. Asking again gives the same page.
   */
  readonly pay: (
    caller: Caller,
    order: string,
  ) => Promise<{ readonly order: OrderView; readonly url: string }>;
  /** The buyer closed the gateway's window; the gateway is asked before anything is given up. */
  readonly abandonPayment: (caller: Caller, order: string) => Promise<OrderView>;
  /** A return of one delivered object, within its seven days (F-14). */
  readonly requestReturn: (
    caller: Caller,
    input: {
      readonly order: string;
      readonly piece: string;
      readonly claim: ReturnClaim;
      readonly note?: Personal;
    },
  ) => Promise<OrderView>;
  /** Anyone's pincode check: nothing is recorded, and the checkout asks again. */
  readonly quote: (input: {
    readonly pincode: string;
    readonly listings: readonly string[];
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  }) => Promise<QuoteView>;
}

export const ORDER = contract<OrderContract>('order.buyer');

/** DM-01 §12. Only a matching closure can identify the buyer for the vault. */
export interface OrderClosure {
  readonly buyerFor: (order: string, closedAt: Date, synthetic: boolean) => Promise<string | null>;
}
export const ORDER_CLOSURE = contract<OrderClosure>('order.closure');

/** R-0041. The notification worker can resolve only the matching consumer order.
 * Invoice events are keyed by the invoice UUID, not a payment intent. */
export interface PaymentRecipient {
  readonly buyerFor: (
    order: string,
    synthetic: boolean,
    fact:
      | { readonly kind: 'invoice'; readonly grossMinor: string }
      | { readonly kind: 'failure'; readonly intent: string }
      | { readonly kind: 'refund'; readonly intent: string; readonly refundedMinor: string },
  ) => Promise<string | null>;
}
export const PAYMENT_RECIPIENT = contract<PaymentRecipient>('order.paymentRecipient');

/** What ENG-01 needs to know of an order to decide its next step. */
export interface OrderStateView {
  readonly order: string;
  readonly state: OrderState;
  readonly paymentIntent: string | null;
  /** Each object of the order: its piece, the reservation it binds, and where it stands. */
  readonly allocations: readonly {
    readonly allocationId: string;
    readonly piece: string | null;
    readonly reservation: string | null;
    readonly state: 'awaiting_confirmation' | 'confirmed' | 'superseded' | 'released' | 'returned';
  }[];
  readonly isSynthetic: boolean;
}

/** DM-12's cancellation reasons (§04). */
export type OrderCancelReason =
  | 'ORDER.PAYMENT_FAILED'
  | 'ORDER.LATE_CAPTURE_REFUND'
  | 'ORDER.CUSTOMER_CANCELLED'
  | 'ORDER.QC_FULL_REFUND'
  | 'ORDER.NOT_RECONCILED_REFUND'
  | 'ORDER.COMMISSION_OVERRUN_REFUND';

/**
 * SVC-09's commands for ENG-01 (DM-11 §09): payment-driven changes, each idempotent by what it
 * cites, issued after SVC-08's and before SVC-10's (DM-00 §22).
 */
export interface OrderCommandsContract {
  readonly state: (order: string) => Promise<OrderStateView | null>;
  /**
   * The payment failed: the order's objects let go and its pieces put back in the buyer's bag,
   * the order kept placed for a capture the gateway may still send (decision 0097).
   */
  readonly paymentFailed: (input: {
    readonly order: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<OrderStateView>;
  readonly cancel: (input: {
    readonly order: string;
    readonly reason: OrderCancelReason;
    readonly refundOwed: boolean;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<OrderStateView>;
  /** DM-12's paid → fulfilling: ENG-01 has routed the order. Asking again changes nothing. */
  readonly startFulfilment: (input: {
    readonly order: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<OrderStateView>;
  /** One object let go (F-03: it failed its inspection), its parcel not sent; the rest go on. */
  readonly releaseObject: (input: {
    readonly order: string;
    readonly piece: string;
    /** `ALLOC.…` */
    readonly reason: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<OrderStateView>;
  /** Where a sold piece's parcel goes, for its label: nothing of the address but the pincode. */
  readonly parcelOf: (piece: string) => Promise<{
    readonly shipment: string;
    readonly order: string;
    readonly pincode: string;
    readonly isSynthetic: boolean;
  } | null>;
}

export const ORDER_COMMANDS = contract<OrderCommandsContract>('order.commands');

/** A return as staff see it in their queue (decision 0103): nothing of the buyer but their order. */
export interface ReturnQueueItem extends ReturnView {
  readonly hasNote?: boolean;
  /** The order's reference, `order_…`. */
  readonly order: string;
  /** When the courier delivered the piece, and so when F-14's seven days end. */
  readonly deliveredAt: Date;
  readonly windowEndsAt: Date;
  /** Damage in transit and misdescription may be approved; the other two claims only declined. */
  readonly approvable: boolean;
  readonly isSynthetic: boolean;
}

/** Which returns a person works on: a decision to make (staff), or an object to receive (the hub). */
export type ReturnQueue = 'to_decide' | 'to_receive';

/** Staff's side of a return (F-14; DM-12 §09): a decision with its reasoning, then the inspection. */
export interface OrderReturnsContract {
  readonly readNote: (caller: Caller, request: string) => Promise<Personal | null>;
  /** Oldest first: asked returns for `order.view`, approved ones for `hub.intake`. */
  readonly queue: (caller: Caller, which: ReturnQueue) => Promise<readonly ReturnQueueItem[]>;
  readonly decide: (
    caller: Caller,
    input: { readonly request: string; readonly approve: boolean; readonly reasoning: string },
  ) => Promise<ReturnView>;
  readonly receive: (
    caller: Caller,
    input: { readonly request: string; readonly confirmed: boolean },
  ) => Promise<ReturnView>;
}

export const ORDER_RETURNS = contract<OrderReturnsContract>('order.returns');
