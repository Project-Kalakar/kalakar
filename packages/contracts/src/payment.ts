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
