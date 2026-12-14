import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-04 §11: what Payment did, keyed by the payment's `pay_` display ID. No event carries a card, a
 * UPI handle, a token of the gateway's or a signature, and never who the buyer is.
 */
export const PAYMENT_TOPIC = 'kalakar.money.payment.v1';
const aggregateType = 'payment_intent';

const uuid = z.string().refine(isUuidV7);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);
const number = z.string().regex(/^[A-Z0-9/-]{1,16}$/);
/** Paise, as decimal text: a JSON number cannot hold every bigint. */
const charged = z.string().regex(/^[1-9][0-9]*$/);
const credited = z.string().regex(/^-[1-9][0-9]*$/);

const document = {
  invoice_ref: uuid,
  invoice_number: number,
  financial_year: z.string().regex(/^[0-9]{2}-[0-9]{2}$/),
  order_ref: z.string().regex(/^(order|corpord)_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  buyer_kind: z.enum(['consumer', 'corporate']),
  currency_code: z.literal('INR'),
  rate_bp: z.int().min(0).max(10_000),
  issued_at: instant,
};

/** An invoice took its number. The ledger moves its tax to what is owed to the government. */
export const InvoiceIssued = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'InvoiceIssued',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...document,
    series: z.enum(['B2C', 'B2B']),
    gross_minor: charged,
    tax_minor: z.string().regex(/^(0|[1-9][0-9]*)$/),
    net_minor: charged,
  },
});

/** A credit note reversed an invoice, whole: its amounts are the invoice's, negative. */
export const CreditNoteIssued = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'CreditNoteIssued',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...document,
    series: z.enum(['CN_B2C', 'CN_B2B']),
    reverses_invoice_ref: uuid,
    reverses_invoice_number: number,
    gross_minor: credited,
    tax_minor: z.string().regex(/^(0|-[1-9][0-9]*)$/),
    net_minor: credited,
  },
});
