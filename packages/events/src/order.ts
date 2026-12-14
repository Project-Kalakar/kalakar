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
