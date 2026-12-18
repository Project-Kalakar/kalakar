import { Personal } from '@kalakar/privacy';
import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  ORDER_RETURNS,
  type BffRequest,
  type OrderReturnsContract,
  type ReturnQueueItem,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// Returns in the console (decision 0103): the queue to decide, each decision passed on exactly as
// written. Every order, piece and reason is invented.
const person = mint('user');
const signedIn = (path: string, body: unknown): BffRequest => ({
  method: 'POST',
  path,
  query: {},
  body,
  correlationId: 'synthetic-correlation',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4318',
    origin: 'http://localhost:4318',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});
const request = mint('req').id;
const requestedAt = new Date('2026-12-17T05:00:00Z');
const deliveredAt = new Date('2026-12-16T05:00:00Z');
const asked: ReturnQueueItem = {
  request,
  order: mint('order').displayId,
  piece: mint('piece').displayId,
  claim: 'RET.DAMAGED_IN_TRANSIT',
  state: 'requested',
  requestedAt,
  decidedAt: null,
  reasoning: null,
  receivedAt: null,
  outcome: null,
  deliveredAt,
  windowEndsAt: new Date(deliveredAt.getTime() + 7 * 86_400_000),
  approvable: true,
  isSynthetic: true,
};

const calls: { method: string; args: unknown[] }[] = [];
const stub: OrderReturnsContract = {
  readNote: (_caller, id) =>
    Promise.resolve(id === request ? Personal.of('Synthetic message') : null),
  queue: (_caller, which) => {
    calls.push({ method: 'queue', args: [which] });
    return Promise.resolve([asked]);
  },
  decide: (_caller, input) => {
    calls.push({ method: 'decide', args: [input] });
    return Promise.resolve({ ...asked, state: 'approved' });
  },
  receive: () => Promise.reject(new Error('not the console')),
};
const contracts = new ContractRegistry();
contracts.bind(ORDER_RETURNS, stub);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

describe('returns in the console (decision 0103)', () => {
  it('shows the returns to decide in the wire form, and nothing of the buyer', async () => {
    const answer = await ask('/returns/list', null);
    expect(answer).toEqual({
      status: 200,
      body: [
        {
          request,
          hasNote: false,
          order: asked.order,
          piece: asked.piece,
          claim: 'RET.DAMAGED_IN_TRANSIT',
          state: 'requested',
          requestedAt: requestedAt.toISOString(),
          deliveredAt: deliveredAt.toISOString(),
          windowEndsAt: '2026-12-23T05:00:00.000Z',
          decidedAt: null,
          reasoning: null,
          approvable: true,
          isSynthetic: true,
        },
      ],
    });
    expect(calls).toEqual([{ method: 'queue', args: ['to_decide'] }]);
  });

  it('shows a note only on its dedicated request', async () => {
    expect(await ask('/returns/note', { request })).toEqual({
      status: 200,
      body: { note: 'Synthetic message' },
    });
  });

  it('passes a decision on as written, its reasons trimmed', async () => {
    expect(
      await ask('/returns/decide', { request, approve: false, reasoning: '  Sample reasons. ' }),
    ).toEqual({ status: 204 });
    expect(calls).toEqual([
      { method: 'decide', args: [{ request, approve: false, reasoning: 'Sample reasons.' }] },
    ]);
  });

  it('refuses a decision with no reasons, or of nothing, before asking Order', async () => {
    for (const body of [
      { request, approve: true, reasoning: '   ' },
      { request, approve: true, reasoning: 'x'.repeat(2_001) },
      { request: 'x', approve: true, reasoning: 'Sample' },
      { request, approve: 'yes', reasoning: 'Sample' },
    ]) {
      expect(await ask('/returns/decide', body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it.each([
    ['ORDER.UNKNOWN_RETURN', 404],
    ['ORDER.RETURN_DECIDED', 409],
    ['ORDER.RETURN_NOT_APPROVABLE', 409],
    ['ORDER.BAD_REQUEST', 422],
  ])('puts %s into words', (code, status) => {
    expect(domainProblem(Object.assign(new Error('x'), { code }))).toMatchObject({
      status,
      body: { code },
    });
  });
});
