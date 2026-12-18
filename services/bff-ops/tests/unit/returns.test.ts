import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  ORDER_RETURNS,
  type BffRequest,
  type OrderReturnsContract,
  type ReturnQueueItem,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { PROBLEMS } from '../../src/problems.js';
import { opsBff } from '../../src/routes.js';

// Returns at the hub (decision 0103): the approved ones on their way back, each received with the
// inspection's answer. Every order, piece and person is invented.
const person = mint('user');
const asked = (path: string, body: unknown, method = 'POST'): BffRequest => ({
  method,
  path,
  query: {},
  body,
  correlationId: 'req_synthetic',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: false,
    opsRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4321',
    origin: 'http://localhost:4321',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});
const request = mint('req').id;
const deliveredAt = new Date('2026-12-16T05:00:00Z');
const approved: ReturnQueueItem = {
  request,
  order: mint('order').displayId,
  piece: mint('piece').displayId,
  claim: 'RET.MISDESCRIBED',
  state: 'approved',
  requestedAt: new Date('2026-12-17T05:00:00Z'),
  decidedAt: new Date('2026-12-17T06:00:00Z'),
  reasoning: 'Sample reasons.',
  receivedAt: null,
  outcome: null,
  deliveredAt,
  windowEndsAt: new Date(deliveredAt.getTime() + 7 * 86_400_000),
  approvable: true,
  isSynthetic: true,
};
const calls: unknown[][] = [];
let queued: ReturnQueueItem[] = [approved];
const stub: OrderReturnsContract = {
  readNote: () => Promise.resolve(null),
  queue: (_caller, which) => {
    calls.push(['queue', which]);
    return Promise.resolve(queued);
  },
  decide: () => Promise.reject(new Error('not the hub')),
  receive: (_caller, input) => {
    calls.push(['receive', input]);
    return Promise.resolve({ ...approved, state: 'received', outcome: 'claim_confirmed' });
  },
};
const contracts = new ContractRegistry();
contracts.bind(ORDER_RETURNS, stub);
const bff = opsBff(contracts);
const ask = async (path: string, body: unknown, method = 'POST') => {
  calls.length = 0;
  return bff.handle(asked(path, body, method));
};

describe('returns at the hub (decision 0103)', () => {
  it('lists the approved returns to receive, and nothing of the buyer', async () => {
    expect(await ask('/returns', null, 'GET')).toEqual({
      status: 200,
      body: [
        {
          request,
          order: approved.order,
          piece: approved.piece,
          claim: 'RET.MISDESCRIBED',
          requestedAt: '2026-12-17T05:00:00.000Z',
          decidedAt: '2026-12-17T06:00:00.000Z',
          deliveredAt: '2026-12-16T05:00:00.000Z',
          isSynthetic: true,
        },
      ],
    });
    expect(calls).toEqual([['queue', 'to_receive']]);
  });

  it('never shows a claim that cannot be approved as one to receive', async () => {
    queued = [{ ...approved, claim: 'RET.CHANGED_MIND' }];
    try {
      await expect(ask('/returns', null, 'GET')).rejects.toThrow('F-14');
    } finally {
      queued = [approved];
    }
  });

  it("receives a return with the inspection's answer, exactly as given", async () => {
    expect(await ask('/returns/receive', { request, confirmed: false })).toEqual({ status: 204 });
    expect(calls).toEqual([['receive', { request, confirmed: false }]]);
    for (const body of [
      { request },
      { request: 'x', confirmed: true },
      { request, confirmed: 1 },
    ]) {
      expect(await ask('/returns/receive', body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it("puts Order's refusals of a receipt into words a person can act on", () => {
    expect(PROBLEMS['ORDER.UNKNOWN_RETURN']?.[0]).toBe(404);
    expect(PROBLEMS['ORDER.RETURN_NOT_APPROVED']?.[0]).toBe(409);
  });
});
