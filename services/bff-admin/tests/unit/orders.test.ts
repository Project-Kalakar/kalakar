import { describe, expect, it } from '@jest/globals';
import {
  ORDER_REGISTER,
  ContractRegistry,
  type BffRequest,
  orderRegisterRecord,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';
import { domainProblem } from '../../src/problems.js';
// Synthetic order only. No customer names, addresses, refunds or provider requests.
const ref = (kind: string, n: string) => kind + '_' + n.repeat(26);
const user = ref('user', '1'),
  buyer = ref('user', '2'),
  order = ref('order', '3'),
  piece = ref('piece', '4');
const placedAt = '2026-11-04T06:30:00.000Z';
const summary = {
  order,
  buyer,
  placedAt,
  pieces: 1,
  isSynthetic: true,
  payableMinor: '150000',
  hasPayment: true,
  state: 'delivered' as const,
};
const detail = {
  ...summary,
  payment: {
    kind: 'recorded' as const,
    intent: ref('pay', '5'),
    state: 'captured' as const,
    capturedMinor: '150000',
    refundedMinor: '0',
    gateway: 'stand_in' as const,
    capturedAt: placedAt,
  },
  cancelReason: null,
  lines: [{ piece, listing: ref('listing', '6'), unitPriceMinor: '150000', lineNo: 1 }],
  promise: {
    dispatchBy: '2026-11-05',
    deliveryEarliest: '2026-11-06',
    deliveryLatest: '2026-11-08',
  },
  timeline: [
    {
      kind: 'delivered',
      confidence: 'reported' as const,
      occurredAt: '2026-11-07T09:00:00.000Z',
      expectedOn: null,
    },
  ],
  returns: [
    {
      piece,
      state: 'requested' as const,
      requestedAt: '2026-11-07T10:00:00.000Z',
      claim: 'RET.MISDESCRIBED' as const,
    },
  ],
};

const calls: unknown[] = [];
const contracts = new ContractRegistry();
contracts.bind(ORDER_REGISTER, {
  page: (caller, input) => {
    calls.push(['page', caller.actor, input]);
    return Promise.resolve({ items: [summary], next: order });
  },
  read: (caller, input) => {
    calls.push(['read', caller.actor, input]);
    return Promise.resolve(detail);
  },
});
const bff = adminBff(contracts);
const ask = (path: string, body: unknown, accountKind: 'staff' | 'buyer' = 'staff') => {
  const request: BffRequest = {
    method: 'POST',
    path,
    query: {},
    body,
    correlationId: 'sample-order-request',
    caller: { accountKind, actor: user, onBehalfOf: null, sessionId: mint('user').id },
    browser: {
      adminRequest: true,
      fetchSite: 'same-origin',
      host: 'localhost:4318',
      origin: 'http://localhost:4318',
      cookie: undefined,
      ip: null,
      userAgent: null,
    },
  };
  return bff.handle(request);
};
describe('Order register', () => {
  it('passes the staff identity, state and cursor only to the register', async () => {
    calls.length = 0;
    const query = { before: ref('order', '7'), state: 'delivered' };
    expect(await ask('/orders/list', query)).toEqual({
      status: 200,
      body: { items: [summary], next: order },
    });
    expect(await ask('/orders/read', { order })).toEqual({ status: 200, body: detail });
    expect(calls).toEqual([
      ['page', user, query],
      ['read', user, { order }],
    ]);
  });
  it('refuses a buyer before looking up any record', async () => {
    calls.length = 0;
    expect(await ask('/orders/list', {}, 'buyer')).toMatchObject({
      status: 403,
      body: { code: 'ADMIN.STAFF_REQUIRED' },
    });
    expect(await ask('/orders/read', { order }, 'buyer')).toMatchObject({
      status: 403,
      body: { code: 'ADMIN.STAFF_REQUIRED' },
    });
    expect(calls).toEqual([]);
  });
  it('refuses unknown fields, scope changes and IDs of the wrong type', async () => {
    calls.length = 0;
    for (const input of [
      { before: piece },
      { state: 'captured' },
      { isSynthetic: false },
      { buyer },
    ]) {
      expect((await ask('/orders/list', input)).status).toBe(400);
    }
    for (const input of [{ order: piece }, { order, action: 'cancel' }, { order, buyer }]) {
      expect((await ask('/orders/read', input)).status).toBe(400);
    }
    expect(calls).toEqual([]);
    expect(
      domainProblem(Object.assign(Error('order'), { code: 'ORDER.UNKNOWN_ORDER' })),
    ).toMatchObject({ status: 404 });
    for (const data of [
      { ...detail, note: 'Synthetic' },
      { ...detail, returns: [{ ...detail.returns[0], reasoning: 'Synthetic' }] },
      { ...detail, payment: { ...detail.payment, gatewayIntentRef: 'Synthetic' } },
    ])
      expect(orderRegisterRecord.safeParse(data).success).toBe(false);
  });
});
