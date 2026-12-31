import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  MEDIA_DESK,
  PRIVACY_DESK,
  STAFF,
  type BffRequest,
  type BrowserRequest,
  type MediaContract,
  type StaffContract,
} from '@kalakar/contracts';
import { Personal, type PrivacyDesk } from '@kalakar/privacy';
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

const person = mint('user');
/** A signed-in member of staff, from the console's own page. */
const signedIn = (path: string, body: unknown, method = 'POST'): BffRequest => ({
  ...refresh,
  method,
  path,
  body,
  caller: {
    accountKind: 'staff',
    actor: person.displayId,
    onBehalfOf: null,
    sessionId: person.id,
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
});

describe('where a request comes from', () => {
  const ask = (browser: Partial<BrowserRequest>, over: Partial<BffRequest> = {}) => {
    const request = signedIn('/auth/refresh', null);
    if (request.browser === undefined) throw new Error('Expected a browser');
    return bff.handle({ ...request, browser: { ...request.browser, ...browser }, ...over });
  };
  const ORIGIN_REFUSED = { status: 403, body: { code: 'ADMIN.ORIGIN_REFUSED' } };

  it('must be the console itself, by every sign of it', async () => {
    // Each alone is enough to be refused, the others being right.
    await expect(ask({ adminRequest: false })).resolves.toMatchObject(ORIGIN_REFUSED);
    for (const fetchSite of ['cross-site', 'same-site', 'none']) {
      await expect(ask({ fetchSite })).resolves.toMatchObject(ORIGIN_REFUSED);
      await expect(ask({ fetchSite, origin: undefined })).resolves.toMatchObject(ORIGIN_REFUSED);
    }
    for (const origin of [
      'http://localhost:4319',
      'null',
      'http://localhost:4318/x',
      'not a url',
    ]) {
      await expect(ask({ origin })).resolves.toMatchObject(ORIGIN_REFUSED);
    }
    await expect(ask({})).resolves.toMatchObject({ status: 401 }); // only the cookie is missing
  });

  it('must be a member of staff, with a session of their own', async () => {
    const STAFF_REQUIRED = { status: 403, body: { code: 'ADMIN.STAFF_REQUIRED' } };
    const caller = { actor: person.displayId, onBehalfOf: null, sessionId: person.id };
    for (const path of ['/staff/suspend', '/auth/sign-out', '/media/uploads/open']) {
      for (const accountKind of ['buyer', 'artisan', 'corporate_contact', undefined] as const) {
        await expect(
          bff.handle({
            ...signedIn(path, {}),
            caller: accountKind === undefined ? caller : { ...caller, accountKind },
          }),
        ).resolves.toMatchObject(STAFF_REQUIRED);
      }
      await expect(
        bff.handle({
          ...signedIn(path, {}),
          caller: { ...caller, accountKind: 'staff', sessionId: null },
        }),
      ).resolves.toMatchObject(STAFF_REQUIRED);
      await expect(bff.handle({ ...signedIn(path, {}), caller: null })).resolves.toMatchObject(
        STAFF_REQUIRED,
      );
    }
  });
});

describe('a refused refresh', () => {
  const over = Object.assign(new Error('AUTH.SESSION_OVER'), { code: 'AUTH.SESSION_OVER' });
  const refreshWith = (cookie: string | undefined) => {
    const contracts = new ContractRegistry();
    const staff: Pick<StaffContract, 'refresh'> = { refresh: () => Promise.reject(over) };
    contracts.bind(STAFF, staff as StaffContract);
    const request = signedIn('/auth/refresh', null);
    if (request.browser === undefined) throw new Error('Expected a browser');
    return adminBff(contracts).handle({ ...request, browser: { ...request.browser, cookie } });
  };

  it.each([
    undefined,
    ADMIN_REFRESH_COOKIE + '=short',
    ADMIN_REFRESH_COOKIE + '=' + 'a'.repeat(43),
  ])('takes both cookies away: %s', async (cookie) => {
    const response = await refreshWith(cookie);
    expect(response.status).toBe(401);
    expect(response.headers).toEqual(clearSession({ status: 401 }).headers);
  });
});

describe('each route', () => {
  const user = person.displayId;
  const uuid = person.id;
  const instant = new Date('2026-12-04T10:00:00Z');
  const reasonCode = 'STAFF.SYNTHETIC';
  const calls: { method: string; input: unknown }[] = [];
  /** A service that answers `answer` to everything, and remembers what it was asked. */
  const recorder = (answers: Readonly<Record<string, unknown>>) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => (_caller: unknown, input: unknown) => {
          calls.push({ method, input });
          return Promise.resolve(answers[method]);
        },
      },
    );
  const contracts = new ContractRegistry();
  contracts.bind(
    STAFF,
    recorder({
      invite: { invitationId: uuid, expiresAt: instant, token: 'a'.repeat(43) },
      requestApproval: { requestId: uuid, expiresAt: instant },
      staffName: Personal.of('Synthetic Name'),
      invitationEmail: null,
    }) as StaffContract,
  );
  contracts.bind(
    PRIVACY_DESK,
    recorder({
      lodge: { requestRef: mint('dsar').displayId, alsoHeldAs: [] },
    }) as unknown as PrivacyDesk,
  );
  const ticket = {
    uploadId: uuid,
    assetRef: mint('asset').displayId,
    state: 'open',
    ruleVersion: 1,
    expiresAt: instant.toISOString(),
  };
  contracts.bind(
    MEDIA_DESK,
    recorder({
      openUpload: { ...ticket, upload: null },
      confirmUpload: ticket,
      videoUpload: { ...ticket, part: null },
    }) as MediaContract,
  );
  const desk = adminBff(contracts);
  const requestRef = mint('dsar').displayId;

  it.each<[string, object, string, unknown]>([
    ['/staff/suspend', { userRef: user, reasonCode }, 'suspend', { userRef: user, reasonCode }],
    ['/staff/reinstate', { userRef: user }, 'reinstate', user],
    [
      '/roles/grant',
      { userRef: user, roleName: 'ADMIN' },
      'grantRole',
      { userRef: user, roleName: 'ADMIN' },
    ],
    [
      '/roles/grant',
      { userRef: user, roleName: 'SUPER_ADMIN', approvalId: uuid },
      'grantRole',
      { userRef: user, roleName: 'SUPER_ADMIN', approvalId: uuid },
    ],
    [
      '/roles/revoke',
      { userRef: user, roleName: 'ADMIN', reasonCode },
      'revokeRole',
      { userRef: user, roleName: 'ADMIN', reasonCode },
    ],
    ['/invitations/revoke', { invitationId: uuid }, 'revokeInvitation', uuid],
    ['/invitations/email', { invitationId: uuid }, 'invitationEmail', uuid],
    ['/staff/name', { userRef: user }, 'staffName', user],
    [
      '/approvals/decide',
      { requestId: uuid, decision: 'approved' },
      'decideApproval',
      { requestId: uuid, decision: 'approved' },
    ],
    [
      '/approvals/decide',
      { requestId: uuid, decision: 'rejected', reasonCode },
      'decideApproval',
      { requestId: uuid, decision: 'rejected', reasonCode },
    ],
    [
      '/approvals/super-admin',
      { userRef: user, justification: 'A synthetic reason' },
      'requestApproval',
      {
        subjectRef: user,
        justification: 'A synthetic reason',
        permission: 'system.super_admin.grant',
      },
    ],
    ['/rights/action', { action: 'scope', requestRef }, 'assessScope', requestRef],
    ['/rights/action', { action: 'approve', requestRef }, 'approve', requestRef],
    ['/rights/action', { action: 'execute', requestRef }, 'execute', requestRef],
    ['/rights/action', { action: 'complete', requestRef }, 'complete', requestRef],
    [
      '/rights/action',
      { action: 'close', requestRef, outcome: 'withdrawn', reasonCode },
      'close',
      { requestRef, outcome: 'withdrawn', reasonCode },
    ],
    [
      '/media/video',
      { action: 'abort', uploadId: uuid },
      'videoUpload',
      { action: 'abort', uploadId: uuid },
    ],
    ['/media/uploads/confirm', { uploadId: uuid }, 'confirmUpload', uuid],
  ])('%s %j asks for exactly that', async (path, body, method, input) => {
    calls.length = 0;
    const response = await desk.handle(signedIn(path, body));
    expect([200, 204]).toContain(response.status);
    expect(calls).toEqual([{ method, input }]);
  });

  it('refuses a body that is not what it takes, before anything is asked', async () => {
    calls.length = 0;
    for (const [path, body] of [
      ['/media/video', { action: 'complete', uploadId: uuid, parts: [] }],
      ['/media/video', { action: 'part', uploadId: uuid, partNumber: 0 }],
      ['/staff/suspend', { userRef: user, reasonCode, also: 'this' }],
      ['/staff/suspend', { userRef: 'user_x', reasonCode }],
      ['/approvals/decide', { requestId: uuid, decision: 'maybe' }],
      ['/roles/grant', null],
    ] as const) {
      await expect(desk.handle(signedIn(path, body))).resolves.toMatchObject({
        status: 400,
        body: { code: 'ADMIN.BAD_INPUT' },
      });
    }
    expect(calls).toEqual([]);
  });

  it('shows a name or an address only as the one thing asked for', async () => {
    expect((await desk.handle(signedIn('/staff/name', { userRef: user }))).body).toEqual({
      fullName: 'Synthetic Name',
    });
    expect(
      (await desk.handle(signedIn('/invitations/email', { invitationId: uuid }))).body,
    ).toEqual({ email: null });
  });
});

describe('what a service refuses', () => {
  const refusing = (code: string) => {
    const contracts = new ContractRegistry();
    const desk: Pick<PrivacyDesk, 'lodge'> = {
      lodge: () => Promise.reject(Object.assign(new Error(code), { code })),
    };
    contracts.bind(PRIVACY_DESK, desk as PrivacyDesk);
    return adminBff(contracts).handle(
      signedIn('/rights/lodge', {
        subject: { type: 'staff', ref: person.displayId },
        receivedAt: '2026-12-03T11:00:00Z',
        dueAt: '2026-12-03T12:00:00Z',
        type: 'correction',
      }),
    );
  };

  // A person can bring each of these about by an ordinary mistake: it is told to them, not logged
  // as a fault of ours.
  it.each([
    ['PRIVACY.BAD_VALUE', 422],
    ['PRIVACY.ERASURE_PENDING', 409],
    ['PRIVACY.ERASED', 409],
    ['PRIVACY.SYNTHETIC_MISMATCH', 409],
    ['PRIVACY.REAL_DATA_ON_LOCAL_KEYS', 503],
    ['PRIVACY.NO_ACTIVE_KEY', 503],
    ['PRIVACY.KEYS_BUSY', 503],
    ['MEDIA.VIDEO_DISABLED', 403],
    ['MEDIA.VIDEO_INCOMPLETE', 409],
    ['MEDIA.VIDEO_PART', 422],
    ['MEDIA.VIDEO_UPSCALE', 422],
    ['MEDIA.AUDIO_REVIEW_REQUIRED', 422],
    ['MEDIA.REVIEW_MISMATCH', 422],
    ['MEDIA.UNKNOWN_DETECTOR', 422],
    ['MEDIA.WATERMARK_NOT_CHOSEN', 409],
    ['MEDIA.UNKNOWN_ASSET', 404],
    ['MEDIA.NOT_AWAITING_REVIEW', 409],
    ['MEDIA.ASSET_CHANGED', 409],
    ['MEDIA.REVIEWER_IS_UPLOADER', 403],
    ['MEDIA.REVIEWER_NOT_A_PERSON', 403],
    ['MEDIA.LIKENESS_NOT_CONSENTED', 409],
    ['MEDIA.NOTHING_TO_PUBLISH', 409],
    ['MEDIA.NOT_APPROVED', 409],
  ])('is told in words: %s', async (code, status) => {
    const response = await refusing(code);
    expect(response).toMatchObject({ status, body: { status, code } });
    expect(JSON.stringify(response.body)).not.toMatch(/internal|undefined/);
  });

  it('is not told when nobody has said what it means', async () => {
    await expect(refusing('SOMETHING.ELSE')).rejects.toThrow('SOMETHING.ELSE');
  });
});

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

it('serves private video only to staff through an unambiguous same-origin request', async () => {
  const registry = new ContractRegistry();
  const calls: unknown[] = [];
  const ticket = '10000000-0000-4000-8000-000000000001';
  const path = '/media/review/video';
  const media: Pick<MediaContract, 'readReviewVideo'> = {
    readReviewVideo: (caller, token, range) => {
      calls.push([caller.actor, caller.sessionId, token, range]);
      if (range === 'bytes=2-') return Promise.resolve({ size: 2, window: null });
      if (range === 'bytes=1-1')
        return Promise.resolve({
          size: 2,
          window: { start: 1, end: 1, partial: true },
          bytes: Uint8Array.of(2),
        });
      if (range === 'bytes=0-1')
        return Promise.resolve({
          size: 2,
          window: { start: 0, end: 1, partial: true },
          bytes: Uint8Array.of(1),
        });
      if (range !== undefined) return Promise.resolve(null);
      return Promise.resolve({
        size: 2,
        window: { start: 0, end: 1, partial: false },
        bytes: Uint8Array.of(1, 2),
      });
    },
  };
  registry.bind(MEDIA_DESK, media as MediaContract);
  const server = adminBff(registry);
  const request = { ...signedIn(path, null, 'GET'), query: { ticket } };
  const browser = request.browser;
  if (!browser || !request.caller) throw new Error('Missing synthetic staff request');
  expect(server.isPublic('GET', path)).toBe(false);
  expect((await server.handle({ ...request, caller: null })).status).toBe(403);
  expect(
    (await server.handle({ ...request, caller: { ...request.caller, accountKind: 'buyer' } }))
      .status,
  ).toBe(403);
  for (const query of [
    {},
    { ticket: [ticket, ticket] },
    { ticket, user: 'other' },
    { ticket: 'bad' },
  ]) {
    expect((await server.handle({ ...request, query })).status).toBe(404);
  }
  for (const fetchSite of ['same-site', 'cross-site', 'none']) {
    expect((await server.handle({ ...request, browser: { ...browser, fetchSite } })).status).toBe(
      404,
    );
  }
  expect(calls).toEqual([]);
  const get = (range: string) =>
    server.handle({ ...request, browser: { ...browser, range, adminRequest: false } });
  const partial = await get('bytes=1-1');
  expect(calls).toEqual([[person.displayId, person.id, ticket, 'bytes=1-1']]);
  expect(partial).toEqual({
    status: 206,
    body: Uint8Array.of(2),
    headers: {
      'cache-control': 'private, no-store',
      'accept-ranges': 'bytes',
      'cross-origin-resource-policy': 'same-origin',
      'x-content-type-options': 'nosniff',
      'content-type': 'video/mp4',
      'content-range': 'bytes 1-1/2',
      'content-length': '1',
    },
  });
  const full = await server.handle(request);
  expect(full.status).toBe(200);
  expect(full.headers?.['content-range']).toBeUndefined();
  expect(full.headers?.['content-length']).toBe('2');
  expect(full.body).toEqual(Uint8Array.of(1, 2));
  const invalid = await get('bytes=2-');
  expect(invalid.status).toBe(416);
  expect(invalid.headers?.['content-range']).toBe('bytes */2');
  expect(invalid.body).toBeUndefined();
  for (const range of ['bytes=0-1', 'bytes=0-0']) {
    const missing = await get(range);
    expect(missing.status).toBe(404);
    expect(missing.headers?.['content-range']).toBeUndefined();
    expect(missing.body).toBeUndefined();
  }
});
