import { describe, expect, it } from '@jest/globals';
import type { RawRequest } from '@kalakar/contracts';
import {
  CLOCK_SKEW_MS,
  EVENT_ID_HEADER,
  RETRY_WINDOW_MS,
  SIGNATURE_HEADER,
  failureOf,
  readRazorpayWebhook,
  signRazorpay,
} from '../../src/infrastructure/razorpay-wire.js';

const SECRET = 'unit-test-secret-not-a-real-one-000000';
const AT = new Date('2026-12-17T06:00:00.000Z');

function request(
  body: unknown,
  over: { secret?: string; eventId?: string | null; signature?: string } = {},
): RawRequest {
  const bytes = Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  const headers: Record<string, string> = {
    [SIGNATURE_HEADER]: over.signature ?? signRazorpay(over.secret ?? SECRET, bytes),
  };
  if (over.eventId !== null) headers[EVENT_ID_HEADER] = over.eventId ?? 'evt_Unit000000001';
  return { body: bytes, header: (name) => headers[name.toLowerCase()] };
}

const event = (createdAt: Date, payment: Record<string, unknown> = {}) => ({
  entity: 'event',
  event: 'payment.failed',
  created_at: Math.floor(createdAt.getTime() / 1000),
  payload: {
    payment: {
      entity: {
        id: 'pay_Unit0000000001',
        amount: 120_000,
        currency: 'INR',
        status: 'failed',
        order_id: 'order_Unit00000001',
        method: 'upi',
        error_reason: 'insufficient_funds',
        error_source: 'customer',
        ...payment,
      },
    },
  },
});

describe('failure classes from Razorpay’s reasons (DM-04 §03)', () => {
  it.each([
    ['payment_cancelled', 'customer', 'user_abandoned'],
    ['payment_timed_out', 'customer', 'user_abandoned'],
    ['insufficient_funds', 'customer', 'insufficient_funds'],
    ['payment_risk_check_failed', 'gateway', 'fraud_blocked'],
    ['card_declined', 'customer', 'user_declined'],
    ['incorrect_otp', 'customer', 'user_declined'],
    ['bank_technical_error', 'bank', 'gateway_error'],
    ['payment_failed', 'bank', 'gateway_error'],
    ['something_new', 'customer', 'user_declined'],
    ['something_new', 'bank', 'gateway_error'],
    [null, null, 'gateway_error'],
  ])('%s from %s is %s', (reason, source, expected) => {
    expect(failureOf(reason, source)).toBe(expected);
  });

  it('never calls a failure a timeout: that is the one that may have succeeded', () => {
    for (const reason of ['payment_timed_out', 'server_error', 'gateway_technical_error']) {
      expect(failureOf(reason, 'gateway')).not.toBe('gateway_timeout');
    }
  });
});

describe('reading a call (DM-04 §04)', () => {
  it('reads a signed, fresh call: its ID, type, time and payment, but nothing personal', () => {
    const read = readRazorpayWebhook(
      SECRET,
      request(event(AT, { email: 'x@example.invalid' })),
      AT,
    );
    expect(read).toEqual({
      providerEventId: 'evt_Unit000000001',
      eventType: 'payment.failed',
      createdAt: AT,
      payment: {
        paymentRef: 'pay_Unit0000000001',
        orderRef: 'order_Unit00000001',
        amountMinor: 120_000n,
        currency: 'INR',
        method: 'upi',
        failure: 'insufficient_funds',
      },
      refund: null,
    });
  });

  it('refuses another secret, a missing or malformed signature, and reads nothing from them', () => {
    expect(readRazorpayWebhook(SECRET, request(event(AT), { secret: 'other' }), AT)).toEqual({
      kind: 'unproven',
      providerEventId: 'evt_Unit000000001',
    });
    expect(readRazorpayWebhook(SECRET, request(event(AT), { signature: '' }), AT)).toMatchObject({
      kind: 'unproven',
    });
    expect(
      readRazorpayWebhook(SECRET, request(event(AT), { signature: 'ab'.repeat(31) }), AT),
    ).toMatchObject({ kind: 'unproven' });
    expect(
      readRazorpayWebhook(SECRET, request(event(AT), { eventId: 'bad id with spaces' }), AT),
    ).toEqual({ kind: 'unreadable', providerEventId: null });
  });

  it('wants the event ID and a body of Razorpay’s shape', () => {
    expect(readRazorpayWebhook(SECRET, request(event(AT), { eventId: null }), AT)).toMatchObject({
      kind: 'unreadable',
    });
    expect(readRazorpayWebhook(SECRET, request('{"entity":"event"'), AT)).toMatchObject({
      kind: 'unreadable',
    });
    expect(
      readRazorpayWebhook(SECRET, request({ ...event(AT), entity: 'other' }), AT),
    ).toMatchObject({ kind: 'unreadable' });
  });

  it('takes a retry within 24 hours and five minutes, and refuses one a second later or ahead', () => {
    const at = (ms: number) => new Date(AT.getTime() + ms);
    const edge = RETRY_WINDOW_MS + CLOCK_SKEW_MS;
    expect('kind' in readRazorpayWebhook(SECRET, request(event(AT)), at(edge))).toBe(false);
    expect(readRazorpayWebhook(SECRET, request(event(AT)), at(edge + 1000))).toMatchObject({
      kind: 'stale',
    });
    expect('kind' in readRazorpayWebhook(SECRET, request(event(AT)), at(-CLOCK_SKEW_MS))).toBe(
      false,
    );
    expect(
      readRazorpayWebhook(SECRET, request(event(AT)), at(-CLOCK_SKEW_MS - 1000)),
    ).toMatchObject({
      kind: 'stale',
    });
  });

  it('reads a refund by our receipt, and a payment with no order as nothing to apply', () => {
    const refund = {
      entity: 'event',
      event: 'refund.processed',
      created_at: Math.floor(AT.getTime() / 1000),
      payload: {
        refund: {
          entity: {
            id: 'rfnd_Unit00000001',
            payment_id: 'pay_Unit0000000001',
            amount: 5_000,
            receipt: '019d0000-0000-7000-8000-000000000001',
            status: 'processed',
          },
        },
      },
    };
    expect(readRazorpayWebhook(SECRET, request(refund), AT)).toMatchObject({
      refund: {
        refundRef: 'rfnd_Unit00000001',
        paymentRef: 'pay_Unit0000000001',
        amountMinor: 5_000n,
        receipt: '019d0000-0000-7000-8000-000000000001',
      },
    });
    expect(readRazorpayWebhook(SECRET, request(event(AT, { order_id: null })), AT)).toMatchObject({
      payment: null,
    });
  });
});
