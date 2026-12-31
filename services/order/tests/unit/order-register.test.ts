import { describe, expect, it } from '@jest/globals';
import { orderRegisterRecord, type PaymentIntentView } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import type { AccessContract, Caller } from '@kalakar/permissions';
import { orderRegister } from '../../src/application/order-register.js';
import type { OrderDeps } from '../../src/application/deps.js';

// Synthetic reporting fixture. Use distinct references and more paise than
// a JS number can represent. PostgreSQL ordering is tested separately.
const buyer = mint('user'),
  actor = mint('user'),
  order = mint('order'),
  intent = mint('pay');
const at = new Date('2026-12-02T07:08:00.000Z');
const amount = 9007199254740993n;
const caller: Caller = {
  actor: actor.displayId,
  sessionId: mint('user').id,
  onBehalfOf: null,
  correlationId: 'synthetic',
};
const linked: PaymentIntentView = {
  intent: intent.displayId,
  order: order.displayId,
  amountMinor: amount,
  capturedMinor: amount,
  refundedMinor: 21n,
  gateway: 'stand_in',
  state: 'partly_refunded',
  isSynthetic: true,
  createdAt: at,
  capturedAt: at,
  failureClass: null,
};

function fixture(
  reply: PaymentIntentView | null | Error = linked,
  as = caller.actor,
  hasPayment = true,
  shape: 'piece' | 'empty' | 'set' | 'unlisted' = 'piece',
) {
  const calls: string[] = [];
  const access: AccessContract = {
    evaluate: ({ permission }) => {
      calls.push(permission);
      return Promise.resolve({
        kind: 'permit',
        authority: {
          context: { actor: as, correlationId: caller.correlationId, isSynthetic: true },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: { kind: 'none' },
        },
      });
    },
  };
  const row = {
    order_id: order.id,
    order_ref: order.displayId,
    placed_at: at,
    payable_minor: String(amount),
    state: 'paid',
    pieces: 1,
    is_synthetic: true,
    buyer_principal_id: buyer.id,
    payment_intent_id: hasPayment ? intent.id : null,
    cancel_reason_code: null,
  };
  const piece = mint('piece'),
    listing = mint('listing');
  const client = {
    query: (sql: string) => {
      calls.push(sql);
      if (sql === 'COMMIT') return Promise.resolve({ command: 'COMMIT' });
      if (sql.includes('FROM app.customer_order')) return Promise.resolve({ rows: [row] });
      if (sql.includes('FROM app.order_line'))
        return Promise.resolve({
          rows:
            shape === 'empty'
              ? []
              : [
                  {
                    line_no: 1,
                    piece_id: shape === 'set' ? null : piece.id,
                    listing_id: shape === 'unlisted' ? null : listing.id,
                    unit_price_minor: String(amount),
                  },
                ],
        });
      if (sql.includes('FROM app.order_promise'))
        return Promise.resolve({
          rows: [
            {
              dispatchBy: '2026-12-03',
              deliveryEarliest: '2026-12-04',
              deliveryLatest: '2026-12-05',
            },
          ],
        });
      if (sql.includes('FROM app.timeline_entry'))
        return Promise.resolve({
          rows: [
            {
              entry_kind: 'expected_delivery',
              occurred_at: at,
              timeline_source_confidence: 'expected',
              expected_on: '2026-12-05',
            },
          ],
        });
      return Promise.resolve({ rows: [] });
    },
    release: () => {
      calls.push('released');
    },
  };
  const deps = {
    access: () => access,
    pool: {
      connect: () => Promise.resolve(client),
      query: () => {
        calls.push('list');
        return Promise.resolve({ rows: [row] });
      },
    },
    payments: () => ({
      view: (id: string) => {
        calls.push(id);
        return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
      },
    }),
  };
  const register = orderRegister(deps as unknown as OrderDeps);
  return {
    calls,
    read: () => register.read(caller, { order: order.displayId }),
    register,
    piece,
    listing,
  };
}

describe('Staff order reporting', () => {
  it('refuses incomplete or unsupported lines before any payment read', async () => {
    for (const shape of ['empty', 'set', 'unlisted'] as const) {
      const { calls, read } = fixture(linked, caller.actor, true, shape);
      await expect(read()).rejects.toMatchObject({ code: 'ORDER.UNKNOWN_ORDER' });
      expect(calls).toContain('ROLLBACK');
      expect(calls).not.toContain(intent.displayId);
    }
  });
  it('ends its read-only snapshot before reading only the linked intent', async () => {
    const { calls, read, register, piece, listing } = fixture();
    expect(await register.page(caller, {})).toEqual({
      items: [
        {
          order: order.displayId,
          state: 'paid',
          buyer: buyer.displayId,
          payableMinor: String(amount),
          pieces: 1,
          placedAt: at.toISOString(),
          isSynthetic: true,
          hasPayment: true,
        },
      ],
      next: null,
    });
    expect(calls).toEqual(['order.view', 'list']);
    calls.length = 0;
    const record = orderRegisterRecord.parse(await read());
    expect(record.lines).toEqual([
      {
        lineNo: 1,
        unitPriceMinor: String(amount),
        piece: piece.displayId,
        listing: listing.displayId,
      },
    ]);
    expect(record.timeline).toEqual([
      {
        kind: 'expected_delivery',
        confidence: 'expected',
        occurredAt: at.toISOString(),
        expectedOn: '2026-12-05',
      },
    ]);
    expect(record.payment).toEqual({
      kind: 'recorded',
      intent: intent.displayId,
      state: 'partly_refunded',
      gateway: 'stand_in',
      capturedMinor: String(amount),
      refundedMinor: '21',
      capturedAt: at.toISOString(),
    });
    expect(calls.slice(0, 2)).toEqual([
      'order.view',
      'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
    ]);
    expect(calls.slice(-3)).toEqual(['COMMIT', 'released', intent.displayId]);
  });
  it('does not conflate a missing link, mismatched payment or unavailable service', async () => {
    const none = fixture(linked, caller.actor, false);
    expect((await none.read()).payment).toEqual({ kind: 'not_linked' });
    expect(none.calls.at(-1)).toBe('released');
    for (const answer of [
      null,
      Error('Synthetic outage'),
      { ...linked, intent: mint('pay').displayId },
      { ...linked, order: mint('order').displayId },
      { ...linked, amountMinor: amount - 1n },
      { ...linked, isSynthetic: false },
    ]) {
      expect((await fixture(answer).read()).payment).toEqual({ kind: 'unavailable' });
    }
  });
  it('refuses a delegated, substituted or non-user identity before querying', async () => {
    for (const request of [
      { ...caller, onBehalfOf: buyer.displayId },
      { ...caller, actor: 'system:order.guest_cart' },
      caller,
    ]) {
      const { register, calls } = fixture(
        linked,
        request === caller ? buyer.displayId : request.actor,
      );
      await expect(register.page(request, {})).rejects.toMatchObject({
        code: 'ORDER.UNKNOWN_ORDER',
      });
      await expect(register.read(request, { order: order.displayId })).rejects.toMatchObject({
        code: 'ORDER.UNKNOWN_ORDER',
      });
      expect(calls).toEqual(['order.view', 'order.view']);
    }
  });
});
