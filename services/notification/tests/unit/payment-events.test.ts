import { describe, expect, it } from '@jest/globals';
import {
  InvoiceIssued,
  PaymentFailed,
  RefundCompleted,
  rfc3339,
  type EnvelopeDraft,
} from '@kalakar/events';
import type { Db } from '@kalakar/mongo';
import { hasNotificationV13 } from '../../src/application/store.js';
import { paymentEvents } from '../../src/events/consumers.js';
import { mint } from '@kalakar/testing';
import { paymentTellings } from '../../src/events/payment.js';

// Synthetic event fixtures. The event actor must never become the recipient.
const order = mint('order').displayId,
  pay = mint('pay'),
  user = mint('user'),
  principal = mint('principal');
const context = {
  actor: mint('user').displayId,
  correlationId: mint('req').displayId,
  isSynthetic: true,
};
const at = rfc3339(new Date('2026-12-10T19:45:00Z'));
const base = { context, aggregateId: pay.displayId };
const envelope = (draft: EnvelopeDraft) => ({ ...draft, recorded_at: rfc3339(new Date()) });
const invoice = {
  invoice_ref: pay.id,
  invoice_number: 'TEST/1',
  financial_year: '26-27',
  order_ref: order,
  buyer_kind: 'consumer',
  currency_code: 'INR',
  rate_bp: 0,
  issued_at: at,
  series: 'B2C',
  gross_minor: '100',
  tax_minor: '0',
  net_minor: '100',
} as const;
const failed = envelope(
  PaymentFailed.create({
    ...base,
    payload: {
      order_ref: order,
      failure_class: 'fraud_blocked',
      failed_at: at,
    },
  }),
);
const refunded = envelope(
  RefundCompleted.create({
    ...base,
    payload: {
      order_ref: order,
      refund_ref: mint('user').id,
      currency_code: 'INR',
      refunded_minor: '23',
      reason_code: 'TEST.SAMPLE',
      credit_note_ref: null,
      completed_at: at,
    },
  }),
);
function fixture(buyer: string | null = user.displayId, role: 'buyer' | 'staff' | null = 'buyer') {
  const calls: unknown[] = [];
  return {
    calls,
    deps: {
      orders: () => ({
        buyerFor: (...args: unknown[]) => {
          calls.push(args);
          return Promise.resolve(buyer);
        },
      }),
      vault: () => ({
        principalOf: (...args: unknown[]) => {
          calls.push(args);
          return Promise.resolve(role ? { principalId: principal.id, type: role } : null);
        },
      }),
    },
  };
}
describe('payment event messages', () => {
  it('offers only the order and India date to the matching buyer', async () => {
    for (const [event, key, fact] of [
      [
        envelope(InvoiceIssued.create({ ...base, payload: invoice })),
        'invoice.issued',
        { kind: 'invoice', grossMinor: '100' },
      ],
      [failed, 'payment.failed', { kind: 'failure', intent: pay.displayId }],
      [
        refunded,
        'refund.completed',
        { kind: 'refund', intent: pay.displayId, refundedMinor: '23' },
      ],
    ] as const) {
      const { deps, calls } = fixture();
      expect(await paymentTellings(deps, event)).toEqual([
        {
          templateKey: key,
          recipients: [{ principalId: principal.id, kind: 'buyer' }],
          available: { order, event_date: '2026-12-11' },
        },
      ]);
      expect(calls).toEqual([
        [order, true, fact],
        [['buyer'], user.id],
      ]);
    }
  });
  it('rejects mismatched invoices and unrelated events without resolving any recipient', async () => {
    const { deps, calls } = fixture();
    for (const payload of [
      { ...invoice, buyer_kind: 'corporate' },
      { ...invoice, series: 'B2B' },
      { ...invoice, invoice_ref: mint('pay').id },
      { ...invoice, order_ref: mint('corpord').displayId },
    ] as const) {
      expect(
        await paymentTellings(deps, envelope(InvoiceIssued.create({ ...base, payload }))),
      ).toEqual([]);
    }
    expect(await paymentTellings(deps, { ...failed, event_type: 'PaymentCaptured' })).toEqual([]);
    expect(await paymentTellings(deps, { ...failed, aggregate_id: order })).toEqual([]);
    expect(calls).toEqual([]);
  });
  it('rejects unknown orders, invalid identities and missing or non-buyer principals', async () => {
    for (const buyer of [null, order]) {
      const { deps, calls } = fixture(buyer);
      expect(await paymentTellings(deps, { ...failed, is_synthetic: false })).toEqual([]);
      expect(calls).toEqual([[order, false, { kind: 'failure', intent: pay.displayId }]]);
    }
    for (const role of ['staff', null] as const)
      expect(await paymentTellings(fixture(user.displayId, role).deps, refunded)).toEqual([]);
  });
});

describe('payment subscription compatibility', () => {
  it('requires both matching DM-16 upgrade markers', async () => {
    for (const count of [0, 1, 2]) {
      const db = {
        collection: (name: string) => {
          expect(name).toBe('invariant');
          return {
            countDocuments: (filter: unknown) => {
              expect(filter).toEqual({
                $or: [
                  { _id: 'inv_draft_rule', collection: 'template_draft' },
                  { _id: 'inv_review_matches_draft', collection: 'template_review' },
                ],
              });
              return Promise.resolve(count);
            },
          };
        },
      } as unknown as Db;
      expect(await hasNotificationV13(db)).toBe(count === 2);
    }
  });
  it('subscribes only to the three DM-18 events and writes nothing for an unmatched buyer', async () => {
    const { deps, calls } = fixture(null);
    // Supplying no database or piece reader makes any unintended access fail.
    const worker = paymentEvents(deps as Parameters<typeof paymentEvents>[0]);
    expect(worker.group).toBe('notification.payment');
    expect(worker.topic).toBe('kalakar.money.payment.v1');
    expect(worker.eventTypes).toEqual(['InvoiceIssued', 'PaymentFailed', 'RefundCompleted']);
    expect(await worker.handle(failed)).toBe('handled');
    expect(calls).toEqual([[order, true, { kind: 'failure', intent: pay.displayId }]]);
  });
});
