import { expect, it } from '@jest/globals';
import {
  ACCESS,
  ContractRegistry,
  ORDER_FIGURES,
  PIPELINE,
  STUCK_ORDERS,
  STUCK_PAYOUTS,
  SUPPLY_FIGURES,
  PAYOUT_ENGINE,
  type BffRequest,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { adminBff } from '../../src/routes.js';
import { lastMonth } from '../../src/monitoring.js';

it('turns the calendar in India including January', () => {
  expect(lastMonth(new Date('2026-12-31T18:29:59.999Z'))).toEqual({
    start: '2026-11-01',
    end: '2026-12-01',
  });
  expect(lastMonth(new Date('2026-12-31T18:30:00Z'))).toEqual({
    start: '2026-12-01',
    end: '2027-01-01',
  });
});
it('checks audit access, rounds half up in paise and never substitutes zero for missing figures', async () => {
  const contracts = new ContractRegistry();
  const user = mint('user');
  const request: BffRequest = {
    method: 'POST',
    path: '/monitoring/business',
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
  const bff = adminBff(contracts);
  let allowed = false;
  contracts.bind(ACCESS, {
    evaluate: ({ permission, caller }) => {
      expect(permission).toBe('system.audit.view');
      expect(caller.actor).toBe(user.displayId);
      return Promise.resolve(
        allowed
          ? {
              kind: 'permit',
              authority: {
                context: {
                  actor: caller.actor,
                  correlationId: caller.correlationId,
                  isSynthetic: true,
                },
                permissionUsed: permission,
                granted: { via: 'direct_grant' },
                elevation: { kind: 'none' },
              },
            }
          : { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
      );
    },
  });
  expect((await bff.handle(request)).status).toBe(403);
  allowed = true;
  let paid = 2;
  contracts.bind(ORDER_FIGURES, {
    read: (c, m) => {
      expect(c.actor).toBe(user.displayId);
      expect(m).toEqual(lastMonth(new Date()));
      return Promise.resolve({
        paid,
        totalMinor: paid === 0 ? 0n : 18014398509481985n,
        days: null,
        dispatched: 0,
        returned: 0,
        delivered: 0,
      });
    },
  });
  contracts.bind(SUPPLY_FIGURES, { read: () => Promise.resolve(null) });
  contracts.bind(PIPELINE, { read: () => Promise.resolve(null) });
  const deadline = new Date('2026-12-11T12:00:00Z');
  contracts.bind(STUCK_ORDERS, {
    read: () => Promise.resolve([{ saga: 'late', step: 'pay', deadline, exception: false }]),
  });
  contracts.bind(STUCK_PAYOUTS, {
    read: () =>
      Promise.resolve([{ saga: 'failed', step: 'retry', deadline: null, exception: true }]),
  });
  contracts.bind(PAYOUT_ENGINE, {
    dueSoon: () =>
      Promise.resolve([
        {
          saga: 'sample',
          step: 'send',
          dueAt: deadline,
          overdue: true,
          order: 'order',
          piece: 'piece',
          status: 'running',
          reason: null,
          openExceptions: 0,
        },
      ]),
  });
  expect(await bff.handle(request)).toMatchObject({
    status: 200,
    body: {
      synthetic: true,
      orders: { averageMinor: '9007199254740993' },
      supply: null,
      pipeline: null,
      stuck: [
        { saga: 'late', engine: 'Order', deadline: deadline.toISOString(), exception: false },
        { saga: 'failed', engine: 'Payout', deadline: null, exception: true },
      ],
      due: [{ saga: 'sample', dueAt: deadline.toISOString(), overdue: true, step: 'send' }],
    },
  });
  paid = 0;
  expect(await bff.handle(request)).toMatchObject({
    status: 200,
    body: { orders: { averageMinor: null } },
  });
});
