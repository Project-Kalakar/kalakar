import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RawRequest } from '@kalakar/contracts';
import type { FailureClass } from '@kalakar/events';
import { z } from 'zod';
import type {
  GatewayPayment,
  GatewayRefund,
  PaymentMethod,
  WebhookEvent,
  WebhookRejection,
} from '../domain/gateway.js';

/**
 * Razorpay's webhook, as its documentation gives it (read 17 December 2026; decision 0097):
 * `X-Razorpay-Signature` is the HMAC-SHA256 of the raw body with the webhook secret, in hex;
 * `x-razorpay-event-id` is unique per event and the same on every retry; the body carries the
 * event's creation time in Unix seconds. The stand-in speaks exactly this form, so this reader is
 * the one production uses.
 */
export const SIGNATURE_HEADER = 'x-razorpay-signature';
export const EVENT_ID_HEADER = 'x-razorpay-event-id';

/**
 * Razorpay retries a failed delivery "for 24 hours after event creation timestamp": a call older
 * than that is not a retry, so it may be a capture played again (DM-04 §04). Five minutes either
 * way for the two clocks.
 */
export const RETRY_WINDOW_MS = 24 * 60 * 60 * 1000;
export const CLOCK_SKEW_MS = 5 * 60 * 1000;

const EVENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX = /^[0-9a-f]{64}$/;
const ref = (prefix: string) => z.string().regex(new RegExp(`^${prefix}_[A-Za-z0-9]{1,40}$`));
const money = z.int().min(0).max(Number.MAX_SAFE_INTEGER);

const paymentEntity = z.object({
  id: ref('pay'),
  amount: money,
  currency: z.string().regex(/^[A-Z]{3}$/),
  status: z.string().max(40),
  order_id: ref('order').nullable(),
  method: z.string().max(40).nullable().optional(),
  error_reason: z.string().max(80).nullable().optional(),
  error_source: z.string().max(40).nullable().optional(),
});
const refundEntity = z.object({
  id: ref('rfnd'),
  payment_id: ref('pay'),
  amount: money,
  receipt: z.string().max(40).nullable().optional(),
  status: z.string().max(40),
});
const body = z.object({
  entity: z.literal('event'),
  event: z.string().regex(/^[a-z_]+\.[a-z_]+$/),
  created_at: z.int().min(0),
  payload: z.object({
    payment: z.object({ entity: paymentEntity }).optional(),
    refund: z.object({ entity: refundEntity }).optional(),
  }),
});

export function signRazorpay(secret: string, bytes: Uint8Array): string {
  return createHmac('sha256', secret).update(bytes).digest('hex');
}

const METHODS: ReadonlySet<string> = new Set(['upi', 'card', 'netbanking', 'wallet']);

/**
 * A payment's failure in DM-04 §03's six classes, from Razorpay's documented `error_reason`
 * values; the gateway's own text is never kept. A reason not in the table is the buyer's when
 * Razorpay says the customer was its source, and the gateway's otherwise: never retried as though
 * it were nothing. The table is checked again against the account's own list when Razorpay is
 * connected (decision 0097).
 */
export function failureOf(reason: string | null, source: string | null): FailureClass {
  switch (reason) {
    case 'payment_cancelled':
    case 'payment_timed_out':
      return 'user_abandoned';
    case 'insufficient_funds':
      return 'insufficient_funds';
    case 'payment_risk_check_failed':
      return 'fraud_blocked';
    case 'card_declined':
    case 'authentication_failed':
    case 'incorrect_otp':
    case 'incorrect_pin':
    case 'payment_declined':
      return 'user_declined';
    case 'bank_technical_error':
    case 'server_error':
    case 'gateway_technical_error':
    case 'payment_failed':
      return 'gateway_error';
    case null:
    default:
      return source === 'customer' ? 'user_declined' : 'gateway_error';
  }
}

function paymentOf(entity: z.infer<typeof paymentEntity>): GatewayPayment | null {
  if (entity.order_id === null) return null;
  const method = entity.method ?? null;
  return {
    paymentRef: entity.id,
    orderRef: entity.order_id,
    amountMinor: BigInt(entity.amount),
    currency: entity.currency,
    method: method !== null && METHODS.has(method) ? (method as PaymentMethod) : null,
    failure:
      entity.status === 'failed'
        ? failureOf(entity.error_reason ?? null, entity.error_source ?? null)
        : null,
  };
}

function refundOf(entity: z.infer<typeof refundEntity>): GatewayRefund {
  return {
    refundRef: entity.id,
    paymentRef: entity.payment_id,
    amountMinor: BigInt(entity.amount),
    receipt: entity.receipt ?? null,
  };
}

/**
 * Reads one call: its signature first, over the exact bytes, and only then anything in it. A
 * stranger learns nothing from the answer, and no field of an unsigned body is trusted, its event
 * ID included.
 */
export function readRazorpayWebhook(
  secret: string,
  { body: bytes, header }: RawRequest,
  at: Date,
): WebhookEvent | WebhookRejection {
  const given = header(SIGNATURE_HEADER) ?? '';
  const idText = header(EVENT_ID_HEADER) ?? '';
  const providerEventId = EVENT_ID.test(idText) ? idText : null;
  const expected = Buffer.from(signRazorpay(secret, bytes), 'hex');
  if (!HEX.test(given) || !timingSafeEqual(expected, Buffer.from(given, 'hex'))) {
    return { kind: 'unproven', providerEventId };
  }
  if (providerEventId === null) return { kind: 'unreadable', providerEventId };
  let read;
  try {
    read = body.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch {
    return { kind: 'unreadable', providerEventId };
  }
  if (!read.success) return { kind: 'unreadable', providerEventId };
  const payment = read.data.payload.payment;
  const refund = read.data.payload.refund;
  const event: WebhookEvent = {
    providerEventId,
    eventType: read.data.event,
    createdAt: new Date(read.data.created_at * 1000),
    payment: payment === undefined ? null : paymentOf(payment.entity),
    refund: refund === undefined ? null : refundOf(refund.entity),
  };
  const age = at.getTime() - event.createdAt.getTime();
  if (age < -CLOCK_SKEW_MS || age > RETRY_WINDOW_MS + CLOCK_SKEW_MS)
    return { kind: 'stale', event };
  return event;
}
