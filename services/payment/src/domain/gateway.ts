import type { RawRequest } from '@kalakar/contracts';
import type { FailureClass } from '@kalakar/events';

/** The gateway a payment went through: Razorpay, or development's stand-in for it. */
export type GatewayName = 'razorpay' | 'stand_in';

export type PaymentMethod = 'upi' | 'card' | 'netbanking' | 'wallet';

/** How the browser is sent to pay: a page to open, with what it needs. */
export interface CheckoutHandoff {
  readonly gateway: GatewayName;
  /** Where the browser goes to pay: the gateway's window, or the stand-in's page. */
  readonly url: string;
}

/** A payment as the gateway reports it, in its own references; never a card or a UPI handle. */
export interface GatewayPayment {
  /** The gateway's ID for this one attempt (Razorpay's `pay_…`, fourteen characters). */
  readonly paymentRef: string;
  /** The gateway's order: what an intent is opened as (Razorpay's `order_…`). */
  readonly orderRef: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  readonly method: PaymentMethod | null;
  /** Its class, when it failed: whose problem it was (DM-04 §03). */
  readonly failure: FailureClass | null;
}

export interface GatewayRefund {
  readonly refundRef: string;
  readonly paymentRef: string;
  readonly amountMinor: bigint;
  /** What we sent as the refund's receipt: our refund's own key, so it is found before its reference is. */
  readonly receipt: string | null;
}

/** One signed message from the gateway, read and proven. */
export interface WebhookEvent {
  /** Unique per event, sent again unchanged on every retry: the dedup key (DM-04 §04). */
  readonly providerEventId: string;
  readonly eventType: string;
  /** When the gateway made the event; the replay window is measured from it. */
  readonly createdAt: Date;
  readonly payment: GatewayPayment | null;
  readonly refund: GatewayRefund | null;
}

/**
 * Why a call was not believed. `unproven`: no valid signature, so nothing in it is read, not even
 * its ID. `stale`: signed, but older than the window, so it might be a capture played again.
 */
export type WebhookRejection =
  | { readonly kind: 'unproven'; readonly providerEventId: string | null }
  | { readonly kind: 'stale'; readonly event: WebhookEvent }
  | { readonly kind: 'unreadable'; readonly providerEventId: string | null };

/** What the gateway says now about one of its orders, asked outside any transaction. */
export type GatewayStatus =
  | { readonly kind: 'captured'; readonly payment: GatewayPayment }
  /** A payment is in flight (UPI waiting on the bank): nothing is terminal yet. */
  | { readonly kind: 'pending' }
  /** Every attempt failed or none was made: the last attempt's class, or the buyer's abandonment. */
  | { readonly kind: 'failed'; readonly failure: FailureClass }
  /** The gateway could not be asked: never taken for an answer (DM-04 §03's gateway_timeout). */
  | { readonly kind: 'unknown' };

export interface RefundStarted {
  readonly refundRef: string;
  /** Processed at once, or to be told by webhook. */
  readonly state: 'pending' | 'processed' | 'failed';
}

/** One line of a gateway's settlement: a capture or a refund, by the gateway's payment ID. */
export interface SettlementItem {
  readonly kind: 'payment' | 'refund';
  readonly entityRef: string;
  readonly paymentRef: string;
  /** The gateway's order a payment was for (Razorpay's recon item carries it); null on a refund. */
  readonly orderRef: string | null;
  /** Money in for a payment, out for a refund: positive either way. */
  readonly amountMinor: bigint;
  readonly feeMinor: bigint;
  readonly taxMinor: bigint;
}

export interface SettlementReport {
  readonly settlementRef: string;
  /** The India calendar day the money reached the bank. */
  readonly settledOn: string;
  readonly items: readonly SettlementItem[];
}

/**
 * One payment gateway behind one interface (task 3.14): Razorpay at deploy, a stand-in until then
 * (decision 0094). Everything after it, the webhook's log, the dedup and the state, is the same
 * for either.
 */
export interface PaymentGateway {
  readonly name: GatewayName;
  /** One gateway order for one intent, its receipt the intent's display ID (at most 40 characters). */
  readonly createOrder: (input: {
    readonly amountMinor: bigint;
    readonly receipt: string;
  }) => Promise<{ readonly orderRef: string }>;
  readonly checkout: (input: {
    readonly orderRef: string;
    readonly intent: string;
    readonly amountMinor: bigint;
  }) => CheckoutHandoff;
  /** A signed call, read only after its signature over the exact bytes is proven. */
  readonly readWebhook: (request: RawRequest, at: Date) => WebhookEvent | WebhookRejection;
  readonly status: (orderRef: string) => Promise<GatewayStatus>;
  readonly refund: (input: {
    readonly paymentRef: string;
    readonly amountMinor: bigint;
    /** Ours: sent as the refund's receipt, and the gateway refuses a second refund with it. */
    readonly receipt: string;
  }) => Promise<RefundStarted>;
  /** What the gateway paid out on one India day, line by line. */
  readonly settlements: (day: string) => Promise<readonly SettlementReport[]>;
}
