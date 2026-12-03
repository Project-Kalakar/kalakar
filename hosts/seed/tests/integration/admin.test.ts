import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REQUEST_HEADER,
  adminOperations,
} from '@kalakar/contracts/admin';
import {
  authenticator,
  secretOf,
  startAdminHost,
  syntheticPassword,
} from '../support/admin-host.js';

let app: Awaited<ReturnType<typeof startAdminHost>>;
let code: () => Promise<string>;
let firstUser: string;
const email = 'synthetic-journey@example.test';
const password = syntheticPassword();

beforeAll(async () => {
  app = await startAdminHost();
  const temporary = syntheticPassword();
  const admin = await app.firstAdmin({ email, fullName: 'Synthetic Journey', password: temporary });
  firstUser = admin.userRef;
  code = authenticator(secretOf(admin.otpauthUri));
  expect(
    (
      await post('/auth/complete-enrolment', {
        email,
        password: temporary,
        newPassword: password,
        code: await code(),
      })
    ).status,
  ).toBe(204);
}, 240_000);

afterAll(async () => {
  await app.close();
});

function post(
  path: string,
  body?: object,
  headers: Record<string, string> = {},
): Promise<Response> {
  return fetch(app.origin + '/api/admin' + path, {
    method: 'POST',
    headers: {
      [ADMIN_REQUEST_HEADER]: '1',
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function cookie(response: Response, name: string): string {
  const entry = response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
  if (entry === undefined) throw new Error('Missing session cookie');
  return entry.split(';')[0] ?? '';
}

function session(accessCookie: string): Promise<Response> {
  return fetch(app.origin + '/api/admin/session', { headers: { cookie: accessCookie } });
}

describe('admin over the seed host and real schemas', () => {
  it('refuses a mutation from a different origin', async () => {
    const rejected = await post('/auth/refresh', undefined, {
      origin: 'https://synthetic.example.test',
    });
    expect(rejected.status).toBe(403);
    expect(rejected.headers.getSetCookie()).toEqual([]);
  });

  it('uses scoped cookies, rotates refresh, and revokes on sign-out', async () => {
    const entered = await post('/auth/sign-in', { email, password, code: await code() });
    expect(entered.status).toBe(204);
    expect(entered.headers.get('cache-control')).toBe('no-store');
    expect(await entered.text()).toBe('');
    const access = cookie(entered, ADMIN_ACCESS_COOKIE);
    const refresh = cookie(entered, ADMIN_REFRESH_COOKIE);
    expect((await session('')).status).toBe(401);
    expect((await session(access)).status).toBe(200);
    expect((await session(access + '; ' + access)).status).toBe(401);

    const staff = await fetch(app.origin + '/api/admin/staff', { headers: { cookie: access } });
    expect(staff.status).toBe(200);
    const roster: unknown = await staff.json();
    expect(roster).toEqual([
      {
        userRef: expect.stringMatching(/^user_/),
        status: 'active',
        roles: ['SUPER_ADMIN'],
      },
    ]);

    const renewed = await post('/auth/refresh', undefined, { cookie: refresh });
    expect(renewed.status).toBe(204);
    const current = cookie(renewed, ADMIN_ACCESS_COOKIE);
    const rotated = cookie(renewed, ADMIN_REFRESH_COOKIE);
    expect(rotated).not.toBe(refresh);

    const done = await post('/auth/sign-out', undefined, { cookie: current + '; ' + rotated });
    expect(done.status).toBe(204);
    expect(done.headers.getSetCookie()).toHaveLength(2);
    expect((await session(current)).status).toBe(401);
    expect((await post('/auth/refresh', undefined, { cookie: rotated })).status).toBe(401);
  }, 60_000);

  it('reads the same audit record by subject, actor and correlation without browser tokens', async () => {
    const entered = await post('/auth/sign-in', { email, password, code: await code() });
    expect(entered.status).toBe(204);
    const headers = { cookie: cookie(entered, ADMIN_ACCESS_COOKIE) };
    for (let sweep = 0; sweep < 3; sweep += 1)
      expect(await app.host.runJob('outbox-relay')).toBe(true);

    const entity = await post(
      '/audit/search',
      {
        by: 'entity',
        entityType: 'user_account',
        entityId: firstUser,
      },
      headers,
    );
    expect(entity.status).toBe(200);
    const trail: unknown = await entity.json();
    const activated = adminOperations.audit.output
      .parse(trail)
      .lines.find((line) => line.action === 'activated');
    expect(activated).toBeDefined();
    expect(JSON.stringify(trail)).not.toMatch(/"ipToken"|"userAgentToken"/);
    if (activated === undefined) throw new Error('Synthetic activation audit record missing');

    const person = await post(
      '/audit/search',
      { by: 'person', person: firstUser, as: 'actor' },
      headers,
    );
    expect(person.status).toBe(200);
    expect(
      adminOperations.audit.output.parse(await person.json()).lines.map(({ auditRef }) => auditRef),
    ).toContain(activated.auditRef);
    const request = await post(
      '/audit/search',
      { by: 'request', correlationId: activated.correlationId },
      headers,
    );
    expect(request.status).toBe(200);
    const record = adminOperations.audit.output
      .parse(await request.json())
      .lines.find(({ auditRef }) => auditRef === activated.auditRef);
    expect(record).toMatchObject({
      actor: firstUser,
      elevation: 'none',
      permissionUsed: 'account.self.manage',
    });
  }, 60_000);
});
