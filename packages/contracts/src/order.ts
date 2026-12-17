import type { Caller } from '@kalakar/permissions';
import type { Personal } from '@kalakar/privacy';
import { contract } from './registry.js';

/** A delivery address as the buyer types it. Every part but the pincode and state is personal. */
export interface AddressInput {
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

/** A saved address as Order may show it: its words are a vault token SVC-09 cannot read (0093). */
export interface AddressView {
  readonly address: string;
  readonly pincode: string;
  readonly stateCode: string;
  readonly createdAt: Date;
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
  readonly isSynthetic: boolean;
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
  /** Anyone's pincode check: nothing is recorded, and the checkout asks again. */
  readonly quote: (input: {
    readonly pincode: string;
    readonly listings: readonly string[];
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  }) => Promise<QuoteView>;
}

export const ORDER = contract<OrderContract>('order.buyer');
