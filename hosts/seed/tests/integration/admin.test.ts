import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REFRESH_COOKIE,
  ADMIN_REQUEST_HEADER,
  adminOperations,
  adminProblem,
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
    // The console's own cookie, and nothing else, is a session here.
    const bearer = 'Bearer ' + access.slice(access.indexOf('=') + 1);
    expect(
      (await fetch(app.origin + '/api/admin/session', { headers: { authorization: bearer } }))
        .status,
    ).toBe(401);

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

  it('answers the ordinary mistakes of the rights form in words', async () => {
    const entered = await post('/auth/sign-in', { email, password, code: await code() });
    const headers = { cookie: cookie(entered, ADMIN_ACCESS_COOKIE) };
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const invited = await post(
      '/invitations/create',
      { email: 'synthetic-subject@example.test', roleName: 'ADMIN' },
      headers,
    );
    const { token } = adminOperations.invite.output.parse(await invited.json());
    const tooLong = await post('/auth/accept-invitation', {
      token,
      password: syntheticPassword(),
      fullName: 'क'.repeat(120),
    });
    const said: unknown = await tooLong.json();
    expect([tooLong.status, said]).toMatchObject([422, { code: 'PRIVACY.BAD_VALUE' }]);
    const accepted = await post('/auth/accept-invitation', {
      token,
      password: syntheticPassword(),
      fullName: 'Synthetic Subject',
    });
    const { userRef } = adminOperations.acceptInvitation.output.parse(await accepted.json());
    const lodge = async (
      ref: string,
      type: string,
      receivedIn: number,
    ): Promise<readonly unknown[]> => {
      const response = await post(
        '/rights/lodge',
        {
          subject: { type: 'staff', ref },
          type,
          receivedAt: at(receivedIn),
          dueAt: at(86_400_000),
        },
        headers,
      );
      const body: unknown = await response.json();
      return [response.status, body];
    };
    expect(await lodge(userRef, 'correction', 3_600_000)).toMatchObject([
      422,
      { code: 'PRIVACY.BAD_VALUE' },
    ]);
    expect(await lodge(userRef, 'erasure', -60_000)).toMatchObject([200, {}]);
    expect(await lodge(userRef, 'correction', -60_000)).toMatchObject([
      409,
      { code: 'PRIVACY.ERASURE_PENDING' },
    ]);
  }, 60_000);

  it('reads a name from the vault under step-up, and puts each reading on its log (0032)', async () => {
    const entered = await post('/auth/sign-in', { email, password, code: await code() });
    const headers = { cookie: cookie(entered, ADMIN_ACCESS_COOKIE) };
    const log = () =>
      app.database.asSuperuser(
        'kalakar_vault',
        `SELECT actor, outcome, purpose_stated FROM app.detokenisation_log
          WHERE calling_service = 'SVC-01' ORDER BY recorded_at`,
      );
    const refused = await post('/staff/name', { userRef: firstUser }, headers);
    expect([refused.status, adminProblem.parse(await refused.json()).code]).toEqual([
      403,
      'ACCESS.STEP_UP_REQUIRED',
    ]);
    expect(await log()).toEqual([]);

    expect((await post('/auth/step-up', { code: await code() }, headers)).status).toBe(200);
    const shown = await post('/staff/name', { userRef: firstUser }, headers);
    expect([shown.status, await shown.json()]).toEqual([200, { fullName: 'Synthetic Journey' }]);
    expect(shown.headers.get('cache-control')).toBe('no-store');
    const { invitationId } = adminOperations.invite.output.parse(
      await (
        await post(
          '/invitations/create',
          { email: 'synthetic-awaited@example.test', roleName: 'ADMIN' },
          headers,
        )
      ).json(),
    );
    const awaited = await post('/invitations/email', { invitationId }, headers);
    expect([awaited.status, await awaited.json()]).toEqual([
      200,
      { email: 'synthetic-awaited@example.test' },
    ]);
    expect(await log()).toEqual([
      { actor: firstUser, outcome: 'value', purpose_stated: 'Tell staff accounts apart' },
      { actor: firstUser, outcome: 'value', purpose_stated: 'Tell pending invitations apart' },
    ]);
  }, 90_000);
});

describe('a courier’s signed call, through the real edge (2.04)', () => {
  it('is checked against the bytes as they arrived, and needs no sign-in', async () => {
    // A space a parser would drop: the signature is over what was sent, not what was read.
    const sent = JSON.stringify({
      scans: [
        {
          courier: 'SAMPLE_A',
          awb: 'SAMPLE-999999',
          status: 'SAMPLE PICKED',
          occurred_at: '2026-12-13T04:30:00.000Z',
          event_id: 'synthetic-1',
          place: null,
        },
      ],
    }).replace('{"scans"', '{ "scans"');
    const call = (body: string) => {
      const seconds = String(Math.floor(Date.now() / 1000));
      const mac = createHmac('sha256', app.courierSecret).update(`${seconds}.${sent}`);
      return fetch(app.origin + '/api/courier/sample/scans', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-sample-signature': `t=${seconds},v1=${mac.digest('hex')}`,
        },
        body,
      });
    };
    const known = await call(sent);
    // Believed, and read: the parcel is one nobody here has.
    expect(known.status).toBe(422);
    expect(await known.json()).toEqual({ outcomes: ['unknown_parcel'] });
    expect((await call(sent.replace('999999', '999998'))).status).toBe(401);
    expect((await call(JSON.stringify(JSON.parse(sent)))).status).toBe(401);
  });
});
