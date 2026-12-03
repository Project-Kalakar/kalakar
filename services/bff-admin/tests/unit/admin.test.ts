import { describe, expect, it } from '@jest/globals';
import { ContractRegistry, type BffRequest } from '@kalakar/contracts';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REFRESH_COOKIE,
  adminOperations,
} from '@kalakar/contracts/admin';
import { mint } from '@kalakar/testing';
import { clearSession, setSession } from '../../src/cookies.js';
import { adminBff } from '../../src/routes.js';

const bff = adminBff(new ContractRegistry());
const refresh: BffRequest = {
  method: 'POST',
  path: '/auth/refresh',
  query: {},
  body: null,
  caller: null,
  correlationId: 'synthetic-correlation',
};

describe('the admin HTTP boundary', () => {
  it('exposes only the named pre-session routes', () => {
    expect(bff.isPublic('POST', '/auth/refresh')).toBe(true);
    expect(bff.isPublic('GET', '/auth/refresh')).toBe(false);
    expect(bff.isPublic('POST', '/auth/sign-out')).toBe(false);
    expect(bff.isPublic('GET', '/session')).toBe(false);
  });

  it('routes every documented HTTP operation', async () => {
    for (const { path, method } of Object.values(adminOperations)) {
      const response = await bff.handle({ ...refresh, path, method });
      expect(response.status).toBe(403);
    }
  });

  it('requires the browser mutation header', async () => {
    await expect(bff.handle(refresh)).resolves.toMatchObject({ status: 403 });
  });

  it('rejects browser mutations initiated from another origin on the same site', async () => {
    await expect(
      bff.handle({
        ...refresh,
        browser: {
          adminRequest: true,
          fetchSite: 'same-site',
          host: 'localhost:4318',
          origin: 'http://localhost:4319',
          cookie: undefined,
          ip: null,
          userAgent: null,
        },
      }),
    ).resolves.toMatchObject({ status: 403 });
  });

  it('refuses a rights-request due time that precedes its receipt', async () => {
    const user = mint('user');
    await expect(
      bff.handle({
        ...refresh,
        path: '/rights/lodge',
        body: {
          subject: { type: 'staff', ref: user.displayId },
          receivedAt: '2026-12-03T12:00:00Z',
          dueAt: '2026-12-03T11:00:00Z',
          type: 'correction',
        },
        caller: {
          accountKind: 'staff',
          actor: user.displayId,
          onBehalfOf: null,
          sessionId: user.id,
        },
        browser: {
          adminRequest: true,
          fetchSite: 'same-origin',
          host: 'localhost:4318',
          origin: 'http://localhost:4318',
          cookie: undefined,
          ip: null,
          userAgent: null,
        },
      }),
    ).resolves.toMatchObject({ status: 422 });
  });

  it('issues and clears two httpOnly Secure cookies with the same paths', () => {
    const date = new Date('2026-12-03T12:00:00Z');
    const signedIn = setSession({
      accessToken: 'synthetic.access',
      accessExpiresAt: date,
      refreshToken: 'synthetic-refresh',
      sessionExpiresAt: date,
    });
    expect(signedIn.headers?.['set-cookie']).toEqual([
      ADMIN_ACCESS_COOKIE +
        '=synthetic.access; Path=/api/admin; Expires=Thu, 03 Dec 2026 12:00:00 GMT; Secure; HttpOnly; SameSite=Strict',
      ADMIN_REFRESH_COOKIE +
        '=synthetic-refresh; Path=/api/admin/auth; Expires=Thu, 03 Dec 2026 12:00:00 GMT; Secure; HttpOnly; SameSite=Strict',
    ]);
    expect(clearSession({ status: 204 }).headers?.['set-cookie']).toEqual([
      ADMIN_ACCESS_COOKIE +
        '=; Path=/api/admin; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Strict',
      ADMIN_REFRESH_COOKIE +
        '=; Path=/api/admin/auth; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Strict',
    ]);
  });
});
