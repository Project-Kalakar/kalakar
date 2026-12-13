import { describe, expect, it } from '@jest/globals';
import type { BffRequest, StaffContract } from '@kalakar/contracts';
import { NotPermitted } from '@kalakar/permissions';
import { z } from 'zod';
import {
  accessProblem,
  operationsOf,
  sessionCookies,
  sessionRoutes,
  staffBff,
} from '../../src/index.js';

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

  it('takes a change only from its own page, and reads a GET whatever body it carries', async () => {
    const from = (over: Partial<NonNullable<BffRequest['browser']>>) => ({
      browser: {
        adminRequest: false,
        opsRequest: true,
        cookie: undefined,
        host: 'localhost:4321',
        origin: 'http://localhost:4321',
        fetchSite: 'same-origin',
        ip: null,
        userAgent: null,
        ...over,
      },
    });
    expect(await ask('POST', { n: 2 }, from({}))).toEqual({ status: 204 });
    for (const over of [
      { fetchSite: 'cross-site' },
      { fetchSite: 'same-site' },
      { origin: 'http://elsewhere.example:4321' },
      { origin: 'not an address' },
    ]) {
      expect([over, await ask('POST', { n: 2 }, from(over))]).toMatchObject([
        over,
        { status: 403, body: { code: 'SAMPLE.ORIGIN' } },
      ]);
    }
    expect(await ask('GET', { n: 5 }, from({ fetchSite: 'cross-site' }))).toEqual({
      status: 200,
      body: { n: 1 },
    });
  });

  it('is for staff with a session, and no one else', async () => {
    const someone = { actor: 'user_x', onBehalfOf: null, sessionId: 's', accountKind: 'staff' };
    for (const caller of [
      { ...someone, sessionId: null },
      { ...someone, accountKind: 'buyer' },
      { ...someone, accountKind: 'artisan' },
    ]) {
      expect(await ask('GET', undefined, { caller: caller as BffRequest['caller'] })).toMatchObject(
        {
          status: 403,
          body: { code: 'SAMPLE.STAFF' },
        },
      );
    }
  });

  it('lets a fault of ours go up as it is, to the log', async () => {
    const fault = new Error('a fault of ours');
    const failing = staffBff({
      name: 'failing',
      accessCookie: 'x',
      routes: [operation('read', () => Promise.reject(fault))],
      marked: () => true,
      codes: { origin: 'A.B', staff: 'A.C' },
      problemOf: () => undefined,
    });
    await expect(
      failing.handle({
        method: 'GET',
        path: '/thing',
        query: {},
        body: undefined,
        correlationId: 'synthetic',
        caller: { actor: 'user_x', onBehalfOf: null, sessionId: 's', accountKind: 'staff' },
      }),
    ).rejects.toBe(fault);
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

  it('signs out with its cookies, refreshes only a well-formed token, and words each refusal', async () => {
    const soon = new Date(Date.UTC(2027, 0, 1));
    const pair = {
      accessToken: 'a',
      refreshToken: 'r',
      accessExpiresAt: soon,
      sessionExpiresAt: soon,
    };
    const calls: string[] = [];
    let refreshing: () => Promise<typeof pair> = () => Promise.resolve(pair);
    const staff = {
      signOut: () => {
        calls.push('signOut');
        return Promise.resolve();
      },
      refresh: (token: string) => {
        calls.push('refresh ' + token);
        return refreshing();
      },
      stepUp: () => Promise.reject(Object.assign(new Error('x'), { code: 'AUTH.WRONG_CODE' })),
    } as unknown as StaffContract;
    const console = staffBff({
      name: 'sample',
      accessCookie: cookies.access,
      routes: sessionRoutes(() => staff, cookies, 'SAMPLE.BAD_INPUT'),
      marked: () => true,
      codes: { origin: 'A.B', staff: 'A.C' },
      problemOf: () => undefined,
    });
    const send = (path: string, body: unknown, cookie?: string) =>
      console.handle({
        method: 'POST',
        path,
        query: {},
        body,
        correlationId: 'synthetic',
        caller: { actor: 'user_x', onBehalfOf: null, sessionId: 's', accountKind: 'staff' },
        browser: {
          adminRequest: false,
          opsRequest: true,
          cookie,
          host: 'localhost',
          origin: undefined,
          fetchSite: 'same-origin',
          ip: null,
          userAgent: null,
        },
      });
    const cleared = [
      expect.stringMatching(/^sample-access=; Path=\/api\/sample; Expires=Thu, 01 Jan 1970/),
      expect.stringMatching(/^sample-refresh=; Path=\/api\/sample\/auth; Expires=Thu, 01 Jan 1970/),
    ];
    expect(await send('/auth/sign-out', null)).toEqual({
      status: 204,
      headers: { 'set-cookie': cleared },
    });
    expect(calls).toEqual(['signOut']);
    // A token that cannot be one is never passed on, and ends the session here.
    for (const cookie of [undefined, 'sample-refresh=short', 'sample-refresh=' + '!'.repeat(43)]) {
      expect(await send('/auth/refresh', null, cookie)).toMatchObject({
        status: 401,
        body: { code: 'AUTH.SESSION_OVER' },
        headers: { 'set-cookie': cleared },
      });
    }
    expect(calls).toEqual(['signOut']);
    const token = 'A'.repeat(43);
    expect(await send('/auth/refresh', null, `sample-refresh=${token}`)).toMatchObject({
      status: 204,
    });
    expect(calls).toEqual(['signOut', 'refresh ' + token]);
    // Identity said no: signed out. Something else went wrong: it goes up, and nobody is signed out.
    refreshing = () => Promise.reject(Object.assign(new Error('x'), { code: 'AUTH.SESSION_OVER' }));
    expect(await send('/auth/refresh', null, `sample-refresh=${token}`)).toMatchObject({
      status: 401,
      headers: { 'set-cookie': cleared },
    });
    const fault = new Error('the vault is down');
    refreshing = () => Promise.reject(fault);
    await expect(send('/auth/refresh', null, `sample-refresh=${token}`)).rejects.toBe(fault);
    expect(await send('/auth/step-up', { code: '123456' })).toMatchObject({
      status: 422,
      body: { code: 'AUTH.WRONG_CODE' },
    });
  });

  it('signs out an account no longer active, and refuses what it may not do', () => {
    const denied = (reason: string) =>
      accessProblem(new NotPermitted({ kind: 'deny', reason } as never));
    expect(denied('ACCESS.ACCOUNT_NOT_ACTIVE')).toMatchObject({ status: 401 });
    expect(denied('ACCESS.SESSION_OVER')).toMatchObject({ status: 401 });
    expect(denied('ACCESS.NOT_HELD')).toMatchObject({
      status: 403,
      body: { code: 'ACCESS.NOT_HELD' },
    });
    expect(accessProblem(new NotPermitted({ kind: 'approval_required' } as never))).toMatchObject({
      status: 403,
      body: { code: 'ACCESS.APPROVAL_REQUIRED' },
    });
    expect(accessProblem(new NotPermitted({ kind: 'out_of_scope' } as never))).toMatchObject({
      status: 403,
      body: { code: 'ACCESS.OUT_OF_SCOPE' },
    });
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
