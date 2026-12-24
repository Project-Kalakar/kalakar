import { expect, it } from '@jest/globals';
import {
  ContractRegistry,
  MEDIA_DESK,
  ORDER_RETURNS,
  PAYOUT_ENGINE,
  STAFF,
  type BffRequest,
  type StaffContract,
  type ConsoleSession,
  type MediaContract,
  type OrderReturnsContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';

it('uses live grants for overview counts, suppresses private fields and distinguishes a failure from zero', async () => {
  const registry = new ContractRegistry();
  const user = mint('user');
  const request: BffRequest = {
    method: 'POST',
    path: '/overview',
    body: null,
    query: {},
    correlationId: 'sample',
    caller: { accountKind: 'staff', actor: user.displayId, onBehalfOf: null, sessionId: user.id },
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
  const after = new Date('2099-01-01T00:00:00.000Z');
  let session: ConsoleSession = {
    userRef: user.displayId,
    isSynthetic: true,
    permissions: [],
    mayApprove: false,
    sessionExpiresAt: after,
    elevatedUntil: null,
  };
  const seen: string[] = [];
  const sample = {
    requestedAt: new Date(0),
    expiresAt: after,
    permission: 'system.super_admin.grant' as const,
    requestedBy: user.displayId,
    subjectRef: 'private',
    justification: 'private',
    requestId: 'private',
  };
  const staff: Partial<StaffContract> = {
    consoleSession(caller) {
      expect(caller.actor).toBe(user.displayId);
      return Promise.resolve(session);
    },
    pendingApprovals(caller) {
      seen.push('pending');
      expect(caller.actor).toBe(user.displayId);
      return Promise.resolve([sample, sample]);
    },
    ownApprovals() {
      seen.push('own');
      return Promise.resolve([
        { ...sample, state: 'approved' },
        { ...sample, state: 'used' },
        { ...sample, state: 'approved', expiresAt: new Date(0) },
      ]);
    },
  };
  registry.bind(STAFF, staff as StaffContract);
  let fails = false;
  const media: Partial<MediaContract> = {
    reviewCounts(caller) {
      expect(caller.actor).toBe(user.displayId);
      seen.push('media');
      if (fails) return Promise.reject(new Error('private'));
      return Promise.resolve({ waiting: 4, own: 2, private: 'private' });
    },
  };
  registry.bind(MEDIA_DESK, media as MediaContract);
  registry.bind(PAYOUT_ENGINE, {
    dueSoon(caller) {
      expect(caller.actor).toBe(user.displayId);
      seen.push('payouts');
      const row = {
        saga: 'private',
        step: 'send',
        dueAt: after,
        overdue: true,
        order: 'private',
        piece: 'private',
        status: 'running' as const,
        reason: null,
        openExceptions: 0,
      };
      return Promise.resolve([row, { ...row, overdue: false }, { ...row, overdue: false }]);
    },
  });
  const returns: Partial<OrderReturnsContract> = {
    queue(caller, which) {
      expect(caller.actor).toBe(user.displayId);
      expect(which).toBe('to_decide');
      seen.push('returns');
      const row = {
        request: 'private',
        order: 'private',
        piece: 'private',
        claim: 'RET.DAMAGED_IN_TRANSIT' as const,
        state: 'requested' as const,
        requestedAt: after,
        decidedAt: null,
        reasoning: null,
        receivedAt: null,
        outcome: null,
        deliveredAt: after,
        windowEndsAt: after,
        approvable: true,
        isSynthetic: true,
      };
      return Promise.resolve([row, { ...row, isSynthetic: false }, { ...row, isSynthetic: false }]);
    },
  };
  registry.bind(ORDER_RETURNS, returns as OrderReturnsContract);
  const bff = adminBff(registry);
  const result = () => bff.handle(request);
  expect(await result()).toEqual(
    expect.objectContaining({ status: 200, body: { at: expect.any(String), synthetic: true } }),
  );
  expect(seen).toEqual([]);
  session = {
    ...session,
    mayApprove: true,
    permissions: ['media.review', 'order.view', 'payout.view'],
  };
  const full = await result();
  expect(full.body).toEqual({
    at: expect.any(String),
    synthetic: true,
    approvals: { waiting: 2, ready: 1 },
    media: { waiting: 4, own: 2 },
    payouts: { due: 3, overdue: 1 },
    returns: 1,
  });
  expect(JSON.stringify(full.body)).not.toContain('private');
  expect(seen.sort()).toEqual(['media', 'own', 'payouts', 'pending', 'returns']);
  seen.length = 0;
  fails = true;
  session = {
    ...session,
    isSynthetic: false,
    mayApprove: false,
    permissions: ['media.review', 'order.view'],
  };
  const partial = await result();
  expect(partial.body).toEqual({
    at: expect.any(String),
    synthetic: false,
    media: null,
    returns: 2,
  });
  expect(seen.sort()).toEqual(['media', 'returns']);
  session = { ...session, permissions: ['payout.view'] };
  expect((await result()).body).toEqual({
    at: expect.any(String),
    synthetic: false,
    payouts: { due: 3, overdue: 1 },
  });
});
