import { expect, it } from '@jest/globals';
import { ACCESS, ContractRegistry, type Bff, type BffRequest } from '@kalakar/contracts';
import { deliveryMonitor } from '../../src/delivery.js';

const caller = { actor: 'sample', correlationId: 'trace', sessionId: 'session', onBehalfOf: null };
it('reads each queue independently after audit access, with lag in whole seconds', async () => {
  const contracts = new ContractRegistry();
  let allowed = false;
  let calls = 0;
  contracts.bind(ACCESS, {
    evaluate: ({ permission }) => {
      expect(permission).toBe('system.audit.view');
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
  const start = Date.parse('2026-12-21T00:00:25Z');
  let time = start;
  const monitor = deliveryMonitor(
    contracts,
    [
      {
        service: 'paused',
        counts: () => {
          calls++;
          return Promise.resolve({ unsent: 2, parked: 3, oldestUnsent: new Date(start - 15999) });
        },
      },
      { service: 'down', counts: () => Promise.reject(new Error('private detail')) },
      {
        service: 'idle',
        counts: () => Promise.resolve({ unsent: 0, parked: 1, oldestUnsent: null }),
      },
      {
        service: 'ahead',
        counts: () =>
          Promise.resolve({ unsent: 1, parked: 0, oldestUnsent: new Date(start + 4500) }),
      },
    ],
    () => new Date(time),
  );
  await expect(monitor.read(caller)).rejects.toThrow('deny');
  expect(calls).toBe(0);
  allowed = true;
  expect((await monitor.read(caller)).sources).toEqual([
    { service: 'paused', counts: { unsent: 2, parked: 3, lagSeconds: 15 } },
    { service: 'down', counts: null },
    { service: 'idle', counts: { unsent: 0, parked: 1, lagSeconds: null } },
    { service: 'ahead', counts: { unsent: 1, parked: 0, lagSeconds: 0 } },
  ]);
  const failure = new Error('private');
  const bff: Bff = {
    name: 'courier',
    isPublic: () => true,
    handle: ({ body }) =>
      typeof body === 'number' ? Promise.resolve({ status: body }) : Promise.reject(failure),
  };
  expect(monitor.observe(bff)).toBe(bff);
  const hook = monitor.observe({ ...bff, wantsRaw: true });
  const other = monitor.observe({ ...bff, wantsRaw: true, name: 'payments' });
  const request = (body: unknown): BffRequest => ({
    method: 'POST',
    path: '/',
    query: {},
    caller: null,
    correlationId: 'sample',
    body,
  });
  for (const status of [200, 399, 400, 422, 499, 500])
    expect(await hook.handle(request(status))).toEqual({ status });
  await expect(hook.handle(request(null))).rejects.toBe(failure);
  time += 60000;
  await other.handle(request(403));
  time = start + 1439 * 60000;
  expect(await monitor.read(caller)).toMatchObject({
    observingSince: new Date(start),
    hooks: [
      { service: 'courier', refused: 3, errors: 2 },
      { service: 'payments', refused: 1, errors: 0 },
    ],
  });
  time += 60000;
  expect(await monitor.read(caller)).toMatchObject({
    observingSince: new Date('2026-12-21T00:01:00Z'),
    hooks: [
      { service: 'courier', refused: 0, errors: 0 },
      { service: 'payments', refused: 1, errors: 0 },
    ],
  });
  await hook.handle(request(401));
  expect((await monitor.read(caller)).hooks[0]).toEqual({
    service: 'courier',
    refused: 1,
    errors: 0,
  });
});
