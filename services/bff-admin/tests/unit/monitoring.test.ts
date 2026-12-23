import { expect, it } from '@jest/globals';
import {
  ACCESS,
  RECOVERY_REPORT,
  PROVENANCE_SAMPLE,
  LEDGER_DESK,
  type LedgerContract,
  DELIVERY_REPORT,
  PAYMENT_FAILURES,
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
import { lastDue, lastMonth } from '../../src/monitoring.js';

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
  const delivery = { ...request, path: '/monitoring/delivery' };
  expect((await bff.handle(delivery)).status).toBe(403);
  const recovery = { ...request, path: '/monitoring/recovery' };
  expect((await bff.handle(recovery)).status).toBe(403);
  allowed = true;
  const reportedAt = '2027-01-01T00:00:00.000Z';
  const evidence = {
    state: 'absent' as const,
    reportedAt: null,
    backupAt: null,
    restoredAt: null,
    restoreStartedAt: null,
  };
  contracts.bind(RECOVERY_REPORT, {
    read: (c) => {
      expect(c.actor).toBe(user.displayId);
      return Promise.resolve({ at: reportedAt, evidence, scan: null });
    },
  });
  let missing = false;
  const completedAt = new Date('2026-12-31T22:14:59.999Z');
  contracts.bind(PROVENANCE_SAMPLE, {
    read: (c) => {
      expect(c.actor).toBe(user.displayId);
      return Promise.resolve(missing ? null : { completedAt, breaks: 2 });
    },
  });
  const run = {
    businessDate: '2027-01-01',
    ranAt: new Date(reportedAt),
    balanced: false,
    chainVerified: true,
    postings: 12n,
    debitMinor: 1n,
    creditMinor: 2n,
    coverageBp: null,
  };
  const ledger: Pick<LedgerContract, 'trialBalances'> = {
    trialBalances: (c) => {
      expect(c.actor).toBe(user.displayId);
      return Promise.resolve(
        missing ? [] : [run, { ...run, businessDate: '2026-12-31', balanced: true }],
      );
    },
  };
  contracts.bind(LEDGER_DESK, ledger as LedgerContract);
  expect(await bff.handle(recovery)).toMatchObject({
    status: 200,
    body: {
      at: reportedAt,
      synthetic: true,
      evidence,
      scan: null,
      sample: { completedAt: completedAt.toISOString(), breaks: 2, late: true },
      balance: {
        businessDate: '2027-01-01',
        ranAt: reportedAt,
        balanced: false,
        chainVerified: true,
        dueDay: '2027-01-01',
      },
    },
  });
  missing = true;
  expect(await bff.handle(recovery)).toMatchObject({
    status: 200,
    body: { balance: null, sample: null },
  });
  const at = new Date('2026-12-21T00:00:00Z');
  const observingSince = new Date('2026-12-20T12:00:00Z');
  const sources = [{ service: 'sample', counts: null }];
  const hooks = [{ service: 'courier', errors: 2, refused: 3 }];
  const payments = { attempts: 7, failed: 4, signature: 2, unknown: 1, duplicates: 3, stale: 5 };
  contracts.bind(DELIVERY_REPORT, {
    read: (c) => {
      expect(c.actor).toBe(user.displayId);
      return Promise.resolve({ at, observingSince, sources, hooks });
    },
  });
  contracts.bind(PAYMENT_FAILURES, {
    read: (c, t) => {
      expect(c.actor).toBe(user.displayId);
      expect(t).toEqual(at);
      return Promise.resolve(payments);
    },
  });
  expect(await bff.handle(delivery)).toMatchObject({
    status: 200,
    body: {
      at: at.toISOString(),
      observingSince: observingSince.toISOString(),
      synthetic: true,
      sources,
      hooks,
      payments,
    },
  });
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

it('checks the latest scheduled India run across midnight and the new year', () => {
  expect(lastDue(new Date('2026-12-31T18:59:59.999Z'), 0, 30).day).toBe('2026-12-31');
  expect(lastDue(new Date('2026-12-31T19:00:00Z'), 0, 30).day).toBe('2027-01-01');
  expect(lastDue(new Date('2026-12-31T22:15:00Z'), 3, 45)).toEqual({
    day: '2027-01-01',
    instant: new Date('2026-12-31T22:15:00Z'),
  });
});
