import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-11 §10: what SVC-08 decided about specific pieces. The four reservation events are keyed by the
 * reservation and carry every piece with its own next number in a gapless sequence, so a mirror keyed
 * by the piece (DM-06 §13) can apply them in order across partitions. Confidence is keyed by its
 * subject and takes no number.
 */
export const AVAILABILITY_TOPIC = 'kalakar.demand.availability.v1';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const uuid = z.string().refine(isUuidV7);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);
const origin = z.enum(['cart_hold', 'late_capture_rebind', 'substitution', 'corporate_commitment']);
/** Each piece, and the number this event gives it: exactly one more than the last. */
const pieces = z.array(z.strictObject({ piece_ref: ref('piece'), seq: z.int().min(1) })).min(1);

/** Born held (a cart's) or confirmed (a rebind, a substitution, a corporate commitment). */
export const PiecesReserved = defineEvent({
  topic: AVAILABILITY_TOPIC,
  eventType: 'PiecesReserved',
  eventVersion: 1,
  aggregateType: 'reservation',
  payload: {
    origin,
    /** SVC-09's cart, a cross-service UUID; null on a corporate commitment. */
    holder_cart_id: uuid.nullable(),
    holder_corporate_order_ref: ref('corpord').nullable(),
    sibling_set_ref: ref('sibset').nullable(),
    /** A cart hold's fifteen minutes; null otherwise. */
    hold_expires_at: instant.nullable(),
    pieces,
  },
});

export const ReservationConfirmed = defineEvent({
  topic: AVAILABILITY_TOPIC,
  eventType: 'ReservationConfirmed',
  eventVersion: 1,
  aggregateType: 'reservation',
  payload: {
    origin,
    order_ref: ref('order').nullable(),
    payment_intent_ref: ref('pay'),
    /** The `PaymentCaptured` that confirmed it. */
    capture_event_id: uuid,
    rebind_of_ref: ref('resv').nullable(),
    substitutes_ref: ref('resv').nullable(),
    pieces,
  },
});

export const ReservationExpired = defineEvent({
  topic: AVAILABILITY_TOPIC,
  eventType: 'ReservationExpired',
  eventVersion: 1,
  aggregateType: 'reservation',
  payload: { reason_code: z.literal('RESV.HOLD_TTL'), pieces },
});

export const ReservationReleased = defineEvent({
  topic: AVAILABILITY_TOPIC,
  eventType: 'ReservationReleased',
  eventVersion: 1,
  aggregateType: 'reservation',
  payload: {
    reason_code: z.enum([
      'RESV.CART_REMOVED',
      'RESV.PIECE_WITHDRAWN',
      'RESV.PIECE_LAPSED',
      'RESV.FORCE_RELEASED',
      'RESV.PAYMENT_FAILED',
      'RESV.PAYMENT_ABANDONED',
      'RESV.ORDER_CANCELLED',
    ]),
    closed_from: z.enum(['held', 'payment_pending', 'confirmed']),
    /** DM-04's class, on a payment-side release only; never `gateway_timeout`. */
    payment_failure_class: z
      .enum([
        'user_abandoned',
        'user_declined',
        'insufficient_funds',
        'gateway_error',
        'fraud_blocked',
      ])
      .nullable(),
    pieces,
  },
});

/** A piece's (or a set's) confidence and lapse: what the shop shows as available. */
export const ConfidenceChanged = defineEvent({
  topic: AVAILABILITY_TOPIC,
  eventType: 'ConfidenceChanged',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    /** Basis points; null is "not assessed", which every piece is until a confidence rule exists. */
    confidence_bp: z.int().min(0).max(10_000).nullable(),
    confidence_rule_version_id: uuid.nullable(),
    is_lapsed: z.boolean(),
    lapsed_rule_version_id: uuid.nullable(),
  },
});
