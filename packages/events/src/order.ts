import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/** DM-12 §10: what happened to an order, every event keyed by the order. Its producer is stage 3's. */
export const ORDER_TOPIC = 'kalakar.demand.order.v1';

const paise = z.string().regex(/^(0|[1-9][0-9]*)$/);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);

/**
 * One shipment of an order reached its buyer. It starts revenue and each maker's seven days, so a
 * part-delivered order has one of these for each parcel (DM-12 §07). The amounts are this shipment's.
 */
export const OrderDelivered = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'OrderDelivered',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    shipment_ref: z.string().regex(/^shipment_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    delivered_at: instant,
    /** The consignment status that observed it. */
    evidence_ref: z.string().refine(isUuidV7),
    piece_refs: z.array(z.string().regex(/^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)).min(1),
    gross_minor: paise,
    tax_minor: paise,
    net_minor: paise,
    currency_code: z.literal('INR'),
  },
});

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);

/**
 * An order was placed (DM-12 §10): its lines, its allocations with their reservation-piece pairs,
 * and promise revision 1. Never the address; the buyer by their account's reference only.
 */
export const OrderPlaced = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'OrderPlaced',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    buyer_ref: ref('user'),
    currency_code: z.literal('INR'),
    items_total_minor: paise,
    discount_minor: paise,
    payable_minor: paise,
    lines: z
      .array(
        z.strictObject({
          line_no: z.number().int().min(1),
          line_kind: z.literal('piece'),
          listing_ref: ref('listing'),
          piece_ref: ref('piece'),
          quantity: z.literal(1),
          unit_price_minor: paise,
          line_total_minor: paise,
        }),
      )
      .min(1),
    allocations: z
      .array(
        z.strictObject({
          allocation_id: z.string().refine(isUuidV7),
          line_no: z.number().int().min(1),
          reservation_ref: ref('resv'),
          piece_ref: ref('piece'),
        }),
      )
      .min(1),
    promise: z.strictObject({
      revision_no: z.literal(1),
      dispatch_by_date: day,
      delivery_earliest_date: day,
      delivery_latest_date: day,
      engine_rule_ref: z.string().regex(/^promise\.policy@[1-9][0-9]*$/),
      promise_computation_id: z.string().refine(isUuidV7),
      serviceability_sync_id: z.string().refine(isUuidV7),
      promise_confidence_bp: z.number().int().min(0).max(10_000).nullable(),
    }),
  },
});

/**
 * An order was cancelled (DM-12 §10): why, whether money is owed back, and the coupon redemption to
 * release when it had one.
 */
export const OrderCancelled = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'OrderCancelled',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    reason_code: z.enum([
      'ORDER.PAYMENT_FAILED',
      'ORDER.LATE_CAPTURE_REFUND',
      'ORDER.CUSTOMER_CANCELLED',
      'ORDER.QC_FULL_REFUND',
      'ORDER.NOT_RECONCILED_REFUND',
      'ORDER.COMMISSION_OVERRUN_REFUND',
    ]),
    refund_owed: z.boolean(),
    coupon_redemption_id: z.string().refine(isUuidV7).nullable(),
  },
});

/**
 * The order is paid for things that exist (DM-12 §04): the capture recorded and every reserved
 * object confirmed. Logistics puts a village piece in its next batch on it; ENG-01 routes the order.
 */
export const OrderPaid = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'OrderPaid',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    payment_intent_ref: ref('pay'),
    capture_event_id: z.string().refine(isUuidV7),
    paid_at: instant,
    payable_minor: paise,
    currency_code: z.literal('INR'),
    allocations: z
      .array(
        z.strictObject({
          allocation_id: z.string().refine(isUuidV7),
          line_no: z.number().int().min(1),
          reservation_ref: ref('resv'),
          piece_ref: ref('piece'),
        }),
      )
      .min(1),
  },
});

/**
 * The return window is over (DM-12 revision 1.1, amendment 45): the vault's operational clock starts
 * and ENG-01's saga completes.
 */
export const OrderClosed = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'OrderClosed',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    delivered_at: instant,
    closed_at: instant,
  },
});

const claim = z.enum([
  'RET.DAMAGED_IN_TRANSIT',
  'RET.MISDESCRIBED',
  'RET.NATURAL_VARIATION',
  'RET.CHANGED_MIND',
]);

/** A buyer asked to return an object within its seven days (F-14, DM-12 §09). Opens the pickup. */
export const ReturnRequested = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'ReturnRequested',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    return_request_id: z.string().refine(isUuidV7),
    piece_ref: ref('piece'),
    shipment_ref: ref('shipment'),
    claim_reason_code: claim,
    requested_at: instant,
  },
});

/**
 * The object came back and the hub inspected it (DM-12 §09): whether the claim was confirmed, and
 * whether its maker is paid in full regardless (transit damage is never the maker's problem).
 */
export const ReturnReceived = defineEvent({
  topic: ORDER_TOPIC,
  eventType: 'ReturnReceived',
  eventVersion: 1,
  aggregateType: 'order',
  payload: {
    return_request_id: z.string().refine(isUuidV7),
    piece_ref: ref('piece'),
    claim_reason_code: claim,
    inspection_outcome: z.enum(['claim_confirmed', 'claim_not_confirmed']),
    artisan_paid_in_full: z.boolean(),
    received_at: instant,
  },
});
