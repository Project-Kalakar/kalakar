import { describe, expect, it } from '@jest/globals';
import type { PaymentIntentView, PaymentIntentsContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { mint } from '@kalakar/testing';
import { paymentRecipient } from '../../src/application/payment-recipient.js';

// Synthetic order, database and recorded Payment answer. No gateway adapter.
const buyer = mint('user'),
  order = mint('order').displayId,
  pay = mint('pay'),
  intent = pay.displayId;
const failure = { kind: 'failure', intent } as const;
const refund = { kind: 'refund', intent, refundedMinor: '9007199254740993' } as const;
const saved: PaymentIntentView = {
  intent,
  order,
  isSynthetic: true,
  gateway: 'stand_in',
  state: 'failed',
  failureClass: 'user_declined',
  amountMinor: 9007199254740994n,
  refundedMinor: 0n,
  capturedMinor: 0n,
  createdAt: new Date(),
  capturedAt: null,
};
function fixture(view: PaymentIntentView | null = saved, linked = true) {
  const calls: unknown[] = [];
  const api = paymentRecipient({
    pool: {
      query: (sql: string, args: unknown[]) => {
        expect(sql).toContain('WHERE order_ref=$1 AND is_synthetic=$2');
        calls.push(args);
        return Promise.resolve({
          rows:
            args[0] === order && args[1] === true
              ? [
                  {
                    buyer_principal_id: buyer.id,
                    payment_intent_id: linked ? pay.id : null,
                    payable_minor: saved.amountMinor.toString(),
                  },
                ]
              : [],
        });
      },
    } as unknown as Pool,
    payments: () =>
      ({
        view: (ref: string) => {
          calls.push(ref);
          return Promise.resolve(view);
        },
      }) as PaymentIntentsContract,
  });
  return { calls, read: api.buyerFor };
}
describe('payment recipient', () => {
  it('requires a scoped consumer order and an exact invoice amount without looking up an intent', async () => {
    const { calls, read } = fixture();
    const invoice = { kind: 'invoice', grossMinor: saved.amountMinor.toString() } as const;
    expect(await read(intent, true, invoice)).toBeNull();
    expect(calls).toEqual([]);
    expect(await read(order, false, invoice)).toBeNull();
    expect(await read(order, true, { ...invoice, grossMinor: '1' })).toBeNull();
    expect(await read(order, true, invoice)).toBe(buyer.displayId);
    expect(calls).toEqual([
      [order, false],
      [order, true],
      [order, true],
    ]);
  });
  it('rejects missing links, substituted answers and a later capture', async () => {
    const { read, calls } = fixture();
    expect(await read(order, true, { ...failure, intent: mint('pay').displayId })).toBeNull();
    expect(calls).toEqual([[order, true]]);
    expect(await read(order, true, failure)).toBe(buyer.displayId);
    expect(calls.at(-1)).toBe(intent);
    expect(await fixture(saved, false).read(order, true, failure)).toBeNull();
    expect(await fixture(null).read(order, true, failure)).toBeNull();
    for (const change of [
      { order: mint('order').displayId },
      { intent: mint('pay').displayId },
      { isSynthetic: false },
      { amountMinor: 1n },
      { state: 'captured' },
      { capturedMinor: 1n },
    ] as const)
      expect(await fixture({ ...saved, ...change }).read(order, true, failure)).toBeNull();
  });
  it('requires a positive exact refund covered by a recorded refund', async () => {
    const paid = {
      ...saved,
      capturedMinor: saved.amountMinor,
      refundedMinor: BigInt(refund.refundedMinor),
      state: 'partly_refunded',
    } as const;
    expect(await fixture(paid).read(order, true, refund)).toBe(buyer.displayId);
    expect(
      await fixture({ ...paid, state: 'refunded', refundedMinor: paid.amountMinor }).read(
        order,
        true,
        refund,
      ),
    ).toBe(buyer.displayId);
    expect(await fixture({ ...paid, state: 'captured' }).read(order, true, refund)).toBeNull();
    for (const refundedMinor of ['0', '-1', '9007199254740994'])
      expect(await fixture(paid).read(order, true, { ...refund, refundedMinor })).toBeNull();
  });
});
