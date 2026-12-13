import { describe, expect, it } from '@jest/globals';
import type { BffRequest, StaffContract } from '@kalakar/contracts';
import { NotPermitted } from '@kalakar/permissions';
import { z } from 'zod';
import { operationsOf, sessionCookies, sessionRoutes, staffBff } from '../../src/index.js';

// Two consoles, as two invented ones: what one holds must never reach the other. The admin console's
// own tests cover the rest of this package through a real console's contract.
const operations = {
  read: { method: 'GET', path: '/thing', input: z.null(), output: z.object({ n: z.int() }) },
  write: {
    method: 'POST',
    path: '/thing',
    input: z.strictObject({ n: z.int() }),
    output: z.null(),
  },
} as const;
const operation = operationsOf(operations, 'SAMPLE.BAD_INPUT');
const cookies = { access: 'sample-access', refresh: 'sample-refresh', prefix: '/api/sample' };
const refusal = Object.assign(new Error('x'), { code: 'SAMPLE.NO' });
const bff = staffBff({
  name: 'sample',
  accessCookie: cookies.access,
  routes: [
    operation('read', () => Promise.resolve({ body: { n: 1, secret: 'never sent' } })),
    operation('write', ({ n }) =>
      n === 0
        ? Promise.reject(refusal)
        : n < 0
          ? Promise.reject(new NotPermitted({ kind: 'step_up_required', factor: 'totp' }))
          : Promise.resolve({ body: null }),
    ),
  ],
  marked: (browser) => browser.opsRequest === true,
  codes: { origin: 'SAMPLE.ORIGIN', staff: 'SAMPLE.STAFF' },
  problemOf: (error) =>
    error === refusal ? { status: 409, body: { code: 'SAMPLE.NO' } } : undefined,
});
const ask = (method: string, body: unknown, over: Partial<BffRequest> = {}) =>
  bff.handle({
    method,
    path: '/thing',
    query: {},
    body,
    correlationId: 'synthetic',
    caller: { actor: 'user_x', onBehalfOf: null, sessionId: 's', accountKind: 'staff' },
    browser: {
      adminRequest: false,
      opsRequest: true,
      cookie: undefined,
      host: 'localhost',
      origin: undefined,
      fetchSite: 'same-origin',
      ip: null,
      userAgent: null,
    },
    ...over,
  });

describe('a staff console’s backend', () => {
  it('sends only what the contract says, and takes only what it says', async () => {
    expect(await ask('GET', undefined)).toEqual({ status: 200, body: { n: 1 } });
    expect(await ask('POST', { n: 2 })).toEqual({ status: 204 });
    expect(await ask('POST', { n: 2, more: 1 })).toMatchObject({
      status: 400,
      body: { code: 'SAMPLE.BAD_INPUT' },
    });
    expect(await ask('POST', { n: 1 }, { path: '/other' })).toMatchObject({ status: 404 });
  });

  it('puts its own refusals and the shared ones into words, and lets a fault go up', async () => {
    expect(await ask('POST', { n: 0 })).toMatchObject({ status: 409 });
    expect(await ask('POST', { n: -1 })).toMatchObject({
      status: 403,
      body: { code: 'ACCESS.STEP_UP_REQUIRED', factor: 'totp' },
    });
  });

  it('takes a change only with its own console’s mark', async () => {
    const browser = {
      adminRequest: true,
      opsRequest: false,
      cookie: undefined,
      host: 'localhost',
      origin: undefined,
      fetchSite: 'same-origin',
      ip: null,
      userAgent: null,
    };
    expect(await ask('POST', { n: 2 }, { browser })).toMatchObject({
      status: 403,
      body: { code: 'SAMPLE.ORIGIN' },
    });
    expect(await ask('GET', undefined, { caller: null })).toMatchObject({
      status: 403,
      body: { code: 'SAMPLE.STAFF' },
    });
  });

  it('refuses to be built with two routes for one call', () => {
    const route = operation('read', () => Promise.resolve({ body: { n: 1 } }));
    expect(() =>
      staffBff({
        name: 'twice',
        accessCookie: 'x',
        routes: [route, route],
        marked: () => true,
        codes: { origin: 'A.B', staff: 'A.C' },
        problemOf: () => undefined,
      }),
    ).toThrow('share a method and path');
  });

  it('keeps its session under its own names and path', () => {
    const soon = new Date(Date.UTC(2027, 0, 1));
    const pair = {
      accessToken: 'a',
      refreshToken: 'r',
      accessExpiresAt: soon,
      sessionExpiresAt: soon,
    };
    expect(sessionCookies(cookies).set(pair).headers?.['set-cookie']).toEqual([
      expect.stringMatching(/^sample-access=a; Path=\/api\/sample; .*HttpOnly; SameSite=Strict$/),
      expect.stringMatching(
        /^sample-refresh=r; Path=\/api\/sample\/auth; .*HttpOnly; SameSite=Strict$/,
      ),
    ]);
    const routes = sessionRoutes(() => ({}) as StaffContract, cookies, 'SAMPLE.BAD_INPUT');
    expect(routes.map(({ key, isPublic }) => [key, isPublic])).toEqual([
      ['GET /session', false],
      ['POST /auth/sign-in', true],
      ['POST /auth/refresh', true],
      ['POST /auth/step-up', false],
      ['POST /auth/sign-out', false],
    ]);
  });
});
