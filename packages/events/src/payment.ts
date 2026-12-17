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

const consumerOrder = z.string().regex(/^order_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
/** DM-04 §03's six classes: whose problem it was, never the gateway's own words. */
export const FAILURE_CLASSES = [
  'user_abandoned',
  'user_declined',
  'insufficient_funds',
  'gateway_timeout',
  'gateway_error',
  'fraud_blocked',
] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

/**
 * The gateway has the money (DM-04 §03, §11): the order, what was captured, and how it was paid.
 * Order records it and ENG-01 confirms the reservations; the ledger takes it as a receivable.
 */
export const PaymentCaptured = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'PaymentCaptured',
  eventVersion: 1,
  aggregateType,
  payload: {
    order_ref: consumerOrder,
    currency_code: z.literal('INR'),
    captured_minor: charged,
    method: z.enum(['upi', 'card', 'netbanking', 'wallet']).nullable(),
    captured_at: instant,
  },
});

/**
 * An attempt to pay ended without the money: its class only, because the gateway's own text
 * routinely holds card details (DM-04 §11).
 */
export const PaymentFailed = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'PaymentFailed',
  eventVersion: 1,
  aggregateType,
  payload: {
    order_ref: consumerOrder,
    failure_class: z.enum(FAILURE_CLASSES),
    failed_at: instant,
  },
});

/** Money went back to the buyer: how much, why, and the credit note when there was an invoice. */
export const RefundCompleted = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'RefundCompleted',
  eventVersion: 1,
  aggregateType,
  payload: {
    order_ref: consumerOrder,
    refund_ref: uuid,
    currency_code: z.literal('INR'),
    refunded_minor: charged,
    reason_code: z.string().regex(/^[A-Z]+\.[A-Z_]+$/),
    credit_note_ref: uuid.nullable(),
    completed_at: instant,
  },
});

/**
 * A gateway payout matched line by line (DM-04 §10): the money the reserve may be funded from
 * (D-32). Keyed by the settlement's own ID in the `pay_` form, as an invoice with no intent is
 * (R-0036, decision 0097).
 */
export const SettlementReconciled = defineEvent({
  topic: PAYMENT_TOPIC,
  eventType: 'SettlementReconciled',
  eventVersion: 1,
  aggregateType: 'settlement',
  payload: {
    settlement_ref: uuid,
    gateway: z.enum(['razorpay', 'stand_in']),
    settled_on: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
    currency_code: z.literal('INR'),
    gross_minor: charged,
    fee_minor: z.string().regex(/^(0|[1-9][0-9]*)$/),
    tax_on_fee_minor: z.string().regex(/^(0|[1-9][0-9]*)$/),
    net_minor: z.string().regex(/^-?(0|[1-9][0-9]*)$/),
    reconciled_at: instant,
  },
});
