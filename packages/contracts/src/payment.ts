import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** DM-04 T-04.05: two series of invoices and two of credit notes, each numbered without a gap. */
export const INVOICE_SERIES = ['B2C', 'B2B', 'CN_B2C', 'CN_B2B'] as const;
export type InvoiceSeries = (typeof INVOICE_SERIES)[number];

/** Who an invoice is for. A company's quotes its GSTIN and its purchase order (DM-04 §06). */
export type InvoiceBuyer =
  | { readonly kind: 'consumer'; readonly order: string }
  | {
      readonly kind: 'corporate';
      readonly order: string;
      readonly gstin: string;
      readonly poReference: string;
    };

/** One line as it is asked for: what was charged, tax included. */
export interface NewInvoiceLine {
  readonly piece: string | null;
  readonly description: string;
  readonly hsn: string;
  readonly quantity: number;
  readonly grossMinor: bigint;
}

export interface NewInvoice {
  /** Minted by whoever asks, so that asking again gives the same invoice. */
  readonly invoice: string;
  readonly buyer: InvoiceBuyer;
  /** The GST code of the state the goods go to, two digits. */
  readonly placeOfSupply: string;
  readonly lines: readonly NewInvoiceLine[];
}

export interface InvoiceLineView extends NewInvoiceLine {
  readonly taxMinor: bigint;
  readonly netMinor: bigint;
}

/** An invoice or a credit note, as issued: nothing in it ever changes (DM-04 §06). */
export interface InvoiceView {
  readonly invoice: string;
  readonly number: string;
  readonly series: InvoiceSeries;
  readonly financialYear: string;
  readonly serial: bigint;
  readonly buyer: InvoiceBuyer;
  readonly placeOfSupply: string;
  /** Negative on a credit note, as are the tax, the net and every line. */
  readonly grossMinor: bigint;
  readonly taxMinor: bigint;
  readonly netMinor: bigint;
  readonly rateBp: number;
  readonly lines: readonly InvoiceLineView[];
  /** The invoice this credit note reverses. */
  readonly reverses: string | null;
  /** The credit note that reverses this invoice. */
  readonly creditedBy: string | null;
  readonly issuedAt: Date;
}

/** A GST rate in force today, for whoever prepares an invoice. */
export interface GstRateView {
  readonly hsn: string;
  readonly description: string;
  readonly rateBp: number;
  readonly confirmedByCa: boolean;
}

/** SVC-10, invoices only until the gateway (DM-04; tasks 2.23 to 2.25, decision 0082). */
export interface PaymentContract {
  /** The invoice, with the next number of its series. Asking again with the same ID changes nothing. */
  readonly issueInvoice: (caller: Caller, input: NewInvoice) => Promise<InvoiceView>;
  /** The credit note that reverses the whole of an invoice. An invoice has one at most. */
  readonly creditInvoice: (
    caller: Caller,
    input: { readonly creditNote: string; readonly invoice: string },
  ) => Promise<InvoiceView>;
  readonly viewInvoice: (caller: Caller, invoice: string) => Promise<InvoiceView>;
  /** One series of one financial year, newest first, from below a serial; a hundred at most. */
  readonly listInvoices: (
    caller: Caller,
    input: {
      readonly series: InvoiceSeries;
      readonly financialYear: string;
      readonly below: bigint | null;
    },
  ) => Promise<readonly InvoiceView[]>;
  readonly gstRates: (caller: Caller) => Promise<readonly GstRateView[]>;
}

export const PAYMENT_DESK = contract<PaymentContract>('payment.desk');

/** DM-04 T-04.02's eight states. */
export type PaymentIntentState =
  | 'created'
  | 'pending'
  | 'captured'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'partly_refunded';

/** DM-04 §03's six classes, by whose problem it was. */
export type PaymentFailureClass =
  | 'user_abandoned'
  | 'user_declined'
  | 'insufficient_funds'
  | 'gateway_timeout'
  | 'gateway_error'
  | 'fraud_blocked';

/** One attempt to collect money for one order (DM-04 §03). Nothing of the card, nothing of the buyer. */
export interface PaymentIntentView {
  /** `pay_…` */
  readonly intent: string;
  /** `order_…` */
  readonly order: string;
  readonly state: PaymentIntentState;
  readonly failureClass: PaymentFailureClass | null;
  readonly amountMinor: bigint;
  readonly capturedMinor: bigint;
  readonly refundedMinor: bigint;
  readonly gateway: 'razorpay' | 'stand_in';
  readonly createdAt: Date;
  readonly capturedAt: Date | null;
  readonly isSynthetic: boolean;
}

/** Where the browser goes to pay. */
export interface PaymentHandoff {
  readonly intent: string;
  readonly gateway: 'razorpay' | 'stand_in';
  readonly url: string;
}

/** What the gateway says now, asked outside any transaction; `unknown` is never taken for an answer. */
export type PaymentStatusAnswer =
  | { readonly kind: 'captured' }
  | { readonly kind: 'pending' }
  | { readonly kind: 'failed'; readonly failureClass: PaymentFailureClass }
  | { readonly kind: 'unknown' };

/** DM-04 T-04.08's states. */
export type RefundState =
  'requested' | 'approved' | 'processing' | 'completed' | 'failed' | 'rejected';

export interface RefundView {
  /** The refund's own UUID: its key too. */
  readonly refund: string;
  readonly intent: string;
  readonly amountMinor: bigint;
  readonly reasonCode: string;
  readonly state: RefundState;
  readonly beforeInvoice: boolean;
  readonly requestedAt: Date;
  readonly completedAt: Date | null;
}

/** The stand-in's page (development and tests): what to show and what the buyer chose. */
export interface StandInPaymentPage {
  readonly attempt: (orderRef: string) => {
    readonly orderRef: string;
    readonly intent: string;
    readonly amountMinor: bigint;
    readonly state: 'open' | 'paid' | 'pending' | 'closed';
    /** A payment of this order failed, which the bank may still take (the late-capture drill). */
    readonly failedBefore: boolean;
  } | null;
  readonly finish: (
    orderRef: string,
    outcome: 'paid' | 'declined' | 'insufficient' | 'cancelled' | 'pending',
  ) => Promise<void>;
  /**
   * The bank's later word (decision 0104): a pending UPI payment taken or refused, or a failed one
   * taken after all, as Razorpay documents ("payment.failed can be followed by payment.captured").
   */
  readonly later: (
    orderRef: string,
    answer: 'captured' | 'failed' | 'captured_after_failure',
  ) => Promise<void>;
}

/**
 * SVC-10's intents, refunds and the gateway behind them (DM-04 §03 to §10; tasks 3.14 to 3.18,
 * decision 0097). Asked by Order at checkout, by ENG-01 for refunds and by the buyer BFF for a
 * payment's state; the gateway's own calls arrive at the webhook.
 */
export interface PaymentIntentsContract {
  /** One intent for one order, its gateway order made, and where the browser goes. Again: the same. */
  readonly open: (input: {
    readonly order: string;
    readonly amountMinor: bigint;
    readonly actor: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  }) => Promise<{ readonly view: PaymentIntentView; readonly handoff: PaymentHandoff }>;
  readonly view: (intent: string) => Promise<PaymentIntentView | null>;
  readonly forOrder: (order: string) => Promise<PaymentIntentView | null>;
  /**
   * The buyer closed the gateway's window. The gateway is asked first: a payment in flight or taken
   * is never called abandoned. Otherwise the intent fails as `user_abandoned`.
   */
  readonly abandon: (input: {
    readonly intent: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<PaymentIntentView>;
  /** The gateway's answer now (DM-11 §07's abandonment rule asks it, never a clock alone). */
  readonly status: (intent: string) => Promise<PaymentStatusAnswer>;
  /** Money back, whole or in part, under a reason; asking again with the key changes nothing. */
  readonly refund: (input: {
    readonly intent: string;
    /** Null: everything captured and not yet refunded. */
    readonly amountMinor: bigint | null;
    readonly reasonCode: string;
    readonly key: string;
    readonly actor: string;
    readonly correlationId: string;
  }) => Promise<RefundView>;
  readonly refunds: (intent: string) => Promise<readonly RefundView[]>;
  /** Development and tests only; null where Razorpay is connected. */
  readonly standIn: StandInPaymentPage | null;
}

export const PAYMENT_INTENTS = contract<PaymentIntentsContract>('payment.intents');
