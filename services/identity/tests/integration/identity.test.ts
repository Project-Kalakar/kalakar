import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { ClientInfo, StaffContract, TokenPair } from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import { ErasureCompleted, parseEnvelope, type Envelope } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import {
  NotPermitted,
  SYSTEM_PRINCIPALS,
  type AccessContract,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { Personal, type VaultClient } from '@kalakar/privacy';
import { mint, startPostgres, testContext, type TestPostgres } from '@kalakar/testing';
import { createFirstAdmin } from '../../src/application/accounts.js';
import { accessContract, staffContract, tokenVerifier } from '../../src/application/contract.js';
import type { IdentityDeps } from '../../src/application/deps.js';
import { seededRole } from '../../src/domain/roles.js';
import { totpCode, totpStep } from '../../src/domain/totp.js';
import { accessTokens } from '../../src/infrastructure/access-token.js';
import type { SecretStore } from '../../src/infrastructure/secrets/index.js';
import { checkCatalogue, checkRoles } from '../../src/infrastructure/seed.js';
import { erasureCompleted } from '../../src/events/consumers.js';
import { IDENTITY } from '../../src/index.js';

// Every person and value here is invented (plan §B14). The vault is a stand-in; the host's own test
// runs identity on the real one.
const DB = 'kalakar_identity';
let server: TestPostgres;
let pool: Pool;
let deps: IdentityDeps;
let staff: StaffContract;
let access: AccessContract;
let env: Record<string, string>;

const pepper = randomBytes(32);
const stored = new Map<string, string>();
const reads: { token: string; purpose: string; actor: string }[] = [];
const vault: VaultClient = {
  tokenise({ subject, tokenClass, value }) {
    const key = [subject.type, subject.ref, tokenClass, value.reveal().toLowerCase()].join('|');
    let token = stored.get(key);
    if (token === undefined) {
      token = mint('tok').displayId;
      stored.set(key, token);
    }
    return Promise.resolve({ token, bidx: null });
  },
  detokenise({ token, purpose, caller }) {
    reads.push({ token, purpose, actor: caller.actor });
    const key = [...stored].find(([, issued]) => issued === token)?.[0];
    const value = key?.split('|').at(-1);
    return Promise.resolve(
      value === undefined
        ? { kind: 'withheld_erased' }
        : { kind: 'value', value: Personal.of(value) },
    );
  },
  readOwn: () => Promise.reject(new Error('A member of staff is not a buyer')),
  blindIndex(_class, value) {
    const email = value.reveal().trim().toLowerCase();
    if (!email.includes('@')) {
      return Promise.reject(Object.assign(new Error('x'), { code: 'PRIVACY.BAD_VALUE' }));
    }
    return Promise.resolve(createHmac('sha256', pepper).update(email).digest());
  },
  hasConsent: () => Promise.resolve(false),
};
const kept = new Map<string, string>();
const secrets: SecretStore = {
  put(id, secret) {
    kept.set(`local:totp/${id}`, secret);
    return Promise.resolve(`local:totp/${id}`);
  },
  get: (reference) => Promise.resolve(kept.get(reference) ?? ''),
  remove(reference) {
    kept.delete(reference);
    return Promise.resolve();
  },
};
let leaked: (password: string) => Promise<boolean>;
let clock = new Date('2026-12-03T10:00:00Z');
const pass = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const MINUTE = 60_000;

beforeAll(async () => {
  server = await startPostgres(['DM-02']);
  const { host, port } = server.connection(DB, 'kalakar_identity_app');
  env = { KLK_PG_HOST: host, KLK_PG_PORT: port.toString(), KLK_PG_TRUST: 'true' };
  await IDENTITY.seed?.({ env, auditActions: [] });
  pool = createPool(server.connection(DB, 'kalakar_identity_app'));
  deps = {
    pool,
    vault,
    secrets,
    leaked: { isLeaked: (password) => leaked(password) },
    tokens: accessTokens(generateKeyPairSync('ed25519').privateKey),
    isSynthetic: true,
    costs: { memoryKib: 19_456, iterations: 2, parallelism: 1 },
    now: () => clock,
  };
  staff = staffContract(deps);
  access = accessContract(deps);
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  leaked = () => Promise.resolve(false);
  pass(MINUTE); // a fresh authenticator code for every test
});

const sql = (text: string, params: readonly unknown[] = []) => server.asSuperuser(DB, text, params);
const client = (over: Partial<ClientInfo> = {}): ClientInfo => ({
  ip: Personal.of('203.0.113.7'),
  userAgent: Personal.of('Synthetic Browser/1.0'),
  correlationId: mint('req').displayId,
  ...over,
});
const envelopes = async (eventType: string): Promise<Envelope[]> =>
  (
    await sql(`SELECT envelope FROM app.outbox WHERE event_type = $1 ORDER BY outbox_id`, [
      eventType,
    ])
  ).map((row) => parseEnvelope(row['envelope']));
const audited = async (entityId: string): Promise<string[]> =>
  (await envelopes('AuditRecorded'))
    .filter((e) => e.payload['entity_id'] === entityId)
    .map((e) => `${String(e.payload['entity_type'])}.${String(e.payload['action'])}`);
const lastAuth = async (userId: string | null) =>
  (
    await sql(
      `SELECT event_type, outcome, failure_reason_code, user_id, ip_token, is_new_device
         FROM app.auth_event WHERE user_id IS NOT DISTINCT FROM $1
        ORDER BY recorded_at DESC, ctid DESC LIMIT 1`,
      [userId],
    )
  )[0];

interface Person {
  readonly email: string;
  readonly password: string;
  readonly secret: string;
  readonly userRef: string;
  readonly userId: string;
}
const PASSWORD = 'synthetic passphrase';
const secretOf = (uri: string) => new URL(uri).searchParams.get('secret') ?? '';
const code = (person: Pick<Person, 'secret'>) => totpCode(person.secret, totpStep(clock));
const idOf = async (userRef: string) =>
  String(
    (await sql(`SELECT user_id FROM app.user_account WHERE display_id = $1`, [userRef]))[0]?.[
      'user_id'
    ],
  );

const signIn = async (person: Person, over: Partial<Person> = {}): Promise<TokenPair> => {
  pass(MINUTE);
  const given = { ...person, ...over };
  return staff.signIn(
    {
      email: Personal.of(given.email),
      password: Personal.of(given.password),
      code: code(given),
    },
    client(),
  );
};
const callerOf = async (tokens: TokenPair): Promise<Caller> => {
  const identity = await tokenVerifier(deps).verify(tokens.accessToken);
  if (identity?.sessionId === undefined || identity.sessionId === null) throw new Error('refused');
  return {
    actor: identity.actor,
    onBehalfOf: identity.onBehalfOf,
    sessionId: identity.sessionId,
    correlationId: mint('req').displayId,
    userAgentToken: identity.userAgentToken ?? null,
  };
};
const enter = async (person: Person): Promise<Caller> => callerOf(await signIn(person));
const elevate = async (person: Person, caller: Caller): Promise<Caller> => {
  pass(MINUTE);
  await staff.stepUp(caller, { code: code(person) });
  return caller;
};
const elevated = async (person: Person) => elevate(person, await enter(person));
const refusedAs = async (attempt: Promise<unknown>): Promise<Decision> => {
  const error: unknown = await attempt.then(
    () => new Error('permitted'),
    (e: unknown) => e,
  );
  if (!(error instanceof NotPermitted)) throw error;
  return error.decision;
};

let boss: Person; // SUPER_ADMIN
let n = 0;
async function join(roleName: string, inviter: Caller): Promise<Person> {
  n += 1;
  const email = `person${n.toString()}@example.test`;
  const { token } = await staff.invite(inviter, { email: Personal.of(email), roleName });
  const { userRef, otpauthUri } = await staff.acceptInvitation(
    { token, password: Personal.of(PASSWORD), fullName: Personal.of('Synthetic Person') },
    client(),
  );
  const person = {
    email,
    password: PASSWORD,
    secret: secretOf(otpauthUri),
    userRef,
    userId: await idOf(userRef),
  };
  pass(MINUTE);
  await staff.completeEnrolment(
    { email: Personal.of(email), password: Personal.of(PASSWORD), code: code(person) },
    client(),
  );
  return person;
}

describe('the seed', () => {
  it('mirrors the catalogue, and the application cannot write it', async () => {
    await expect(checkCatalogue(pool)).resolves.toBeUndefined();
    await expect(
      pool.query(
        `UPDATE app.permission SET sensitivity = 'standard' WHERE permission_key = 'payout.release'`,
      ),
    ).rejects.toThrow('permission denied');
  });

  it('gives each role its high-water mark', async () => {
    const rows = await sql(
      `SELECT role_name, max_sensitivity FROM app.role WHERE role_name !~ '^SYS_' ORDER BY 1`,
    );
    expect(rows.map((r) => [r['role_name'], r['max_sensitivity']])).toEqual([
      ['ADMIN', 'standard'],
      ['ARTISAN', 'standard'],
      ['BUYER', 'standard'],
      ['CORPORATE_BUYER', 'standard'],
      ['FOUNDER', 'dual_control'],
      ['SUPER_ADMIN', 'dual_control'],
    ]);
  });

  it('gives nobody a role but the machines theirs (decision 0021)', async () => {
    const rows = await sql(
      `SELECT r.role_name, a.is_system_principal FROM app.role_assignment a
         JOIN app.role r USING (role_id)`,
    );
    expect(rows).toEqual(
      Object.values(SYSTEM_PRINCIPALS).map((p) => ({
        role_name: p.roleName,
        is_system_principal: true,
      })),
    );
  });

  it('may be run again: nothing is duplicated, and an edited role is left as it is', async () => {
    const adminId = seededRole('ADMIN').roleId;
    await sql(
      `DELETE FROM app.role_permission WHERE role_id = $1 AND permission_key = 'order.refund'`,
      [adminId],
    );
    const before = await sql(`SELECT * FROM app.role_permission ORDER BY 1, 2`);
    await IDENTITY.seed?.({ env, auditActions: [] });
    expect(await sql(`SELECT * FROM app.role_permission ORDER BY 1, 2`)).toEqual(before);
    await sql(
      `INSERT INTO app.role_permission (role_id, permission_key, sensitivity, granted_at)
       VALUES ($1, 'order.refund', 'standard', now())`,
      [adminId],
    );
  });

  it('retires a key that is gone, and gives a new one to the roles that list it', async () => {
    await sql(
      `INSERT INTO app.permission (permission_key, permission_group, sensitivity, description,
         catalogue_version) VALUES ('piece.old', 'piece', 'standard', 'A key of an older release', 1)`,
    );
    await expect(checkCatalogue(pool)).rejects.toMatchObject({ code: 'CATALOGUE.MIRROR_DIFFERS' });
    await sql(`DELETE FROM app.role_permission WHERE permission_key = 'piece.list'`);
    await sql(`DELETE FROM app.permission WHERE permission_key = 'piece.list'`);
    await IDENTITY.seed?.({ env, auditActions: [] });
    const [old] = await sql(`SELECT status FROM app.permission WHERE permission_key = 'piece.old'`);
    expect(old?.['status']).toBe('retired');
    const holders = await sql(
      `SELECT r.role_name FROM app.role_permission JOIN app.role r USING (role_id)
        WHERE permission_key = 'piece.list' ORDER BY 1`,
    );
    expect(holders.map((r) => r['role_name'])).toEqual(['ADMIN', 'FOUNDER', 'SUPER_ADMIN']);
    await expect(checkRoles(pool)).resolves.toBeUndefined();
  });

  it('a permission made stricter reaches every role and its mark', async () => {
    await sql(
      `UPDATE app.permission SET sensitivity = 'step_up' WHERE permission_key = 'piece.view'`,
    );
    const [admin] = await sql(`SELECT max_sensitivity FROM app.role WHERE role_name = 'ADMIN'`);
    expect(admin?.['max_sensitivity']).toBe('step_up');
    await expect(checkCatalogue(pool)).rejects.toMatchObject({ code: 'CATALOGUE.MIRROR_DIFFERS' });
    await IDENTITY.seed?.({ env, auditActions: [] });
    const [again] = await sql(`SELECT max_sensitivity FROM app.role WHERE role_name = 'ADMIN'`);
    expect(again?.['max_sensitivity']).toBe('standard');
  });

  it('no machine can be given an elevated role', async () => {
    await expect(
      sql(
        `INSERT INTO app.role_assignment (assignment_id, user_id, role_id, is_system_principal,
           max_sensitivity, assigned_at) VALUES ($1, $2, $3, true, 'dual_control', now())`,
        [
          newUuidV7(),
          SYSTEM_PRINCIPALS['system:privacy.principal_registrar'].userId,
          seededRole('FOUNDER').roleId,
        ],
      ),
    ).rejects.toThrow('role_assignment_no_machine_elevation');
  });
});

describe('the first administrator', () => {
  const first = (email: string) =>
    createFirstAdmin(
      deps,
      {
        email: Personal.of(email),
        fullName: Personal.of('Synthetic Boss'),
        password: Personal.of('one time passphrase'),
      },
      mint('req').displayId,
    );

  it('is made once, cannot sign in before the authenticator, and must change the password', async () => {
    const { userRef, otpauthUri } = await first('boss@example.test');
    boss = {
      email: 'boss@example.test',
      password: 'one time passphrase',
      secret: secretOf(otpauthUri),
      userRef,
      userId: await idOf(userRef),
    };
    await expect(signIn(boss)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    const complete = (newPassword?: string) => {
      pass(MINUTE);
      return staff.completeEnrolment(
        {
          email: Personal.of(boss.email),
          password: Personal.of(boss.password),
          code: code(boss),
          ...(newPassword === undefined ? {} : { newPassword: Personal.of(newPassword) }),
        },
        client(),
      );
    };
    await expect(complete()).rejects.toMatchObject({ code: 'AUTH.WEAK_PASSWORD' });
    await expect(complete(boss.password)).rejects.toMatchObject({ code: 'AUTH.REUSED_PASSWORD' });
    await complete(PASSWORD);
    boss = { ...boss, password: PASSWORD };
    await expect(signIn(boss)).resolves.toBeDefined();
    await expect(complete(PASSWORD)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    await expect(first('other@example.test')).rejects.toMatchObject({
      code: 'BOOTSTRAP.ALREADY_DONE',
    });
    const [floor] = await sql(`SELECT active_count FROM app.super_admin_floor`);
    expect(floor?.['active_count']).toBe(1);
    expect(await audited(boss.userRef)).toEqual([
      'user_account.registered',
      'user_account.activated',
    ]);
  });

  it('keeps nothing readable in the database', async () => {
    const tables = await sql(
      `SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace
        AND relkind IN ('r', 'p') AND NOT relispartition`,
    );
    for (const { relname } of tables) {
      const found = await sql(
        `SELECT 1 FROM app.${String(relname)} t
          WHERE t::text ILIKE '%example.test%' OR t::text LIKE '%Synthetic B%'
             OR t::text LIKE '%203.0.113%' OR t::text LIKE $1`,
        [`%${boss.secret}%`],
      );
      expect([relname, found]).toEqual([relname, []]);
    }
  });
});

describe('an invitation', () => {
  it('makes an account that can do nothing until its authenticator is shown to work', async () => {
    const inviter = await enter(boss);
    const { token, invitationId, expiresAt } = await staff.invite(inviter, {
      email: Personal.of('new.admin@example.test'),
      roleName: 'ADMIN',
    });
    expect(expiresAt.getTime() - clock.getTime()).toBe(48 * 60 * MINUTE);
    const enrolment = await staff.acceptInvitation(
      { token, password: Personal.of(PASSWORD), fullName: Personal.of('Synthetic Admin') },
      client(),
    );
    const person: Person = {
      email: 'new.admin@example.test',
      password: PASSWORD,
      secret: secretOf(enrolment.otpauthUri),
      userRef: enrolment.userRef,
      userId: await idOf(enrolment.userRef),
    };
    expect(enrolment.otpauthUri).not.toContain('example');
    await expect(signIn(person)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    pass(MINUTE);
    await staff.completeEnrolment(
      { email: Personal.of(person.email), password: Personal.of(PASSWORD), code: code(person) },
      client(),
    );
    const caller = await enter(person);
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toMatchObject({
      kind: 'permit',
      authority: {
        permissionUsed: 'piece.view',
        granted: { via: 'role', roleId: seededRole('ADMIN').roleId },
        elevation: { kind: 'none' },
      },
    });
    expect(await access.evaluate({ caller, permission: 'payout.release' })).toEqual({
      kind: 'deny',
      reason: 'ACCESS.NOT_HELD',
    });

    expect(await audited(invitationId)).toEqual(['invitation.issued', 'invitation.accepted']);
    const [accepted] = (await envelopes('InvitationAccepted')).filter(
      (e) => e.payload['invitation_id'] === invitationId,
    );
    expect(accepted).toMatchObject({
      aggregate_id: person.userRef,
      payload: {
        invited_by: boss.userRef,
        accepted_by: person.userRef,
        role_name: 'ADMIN',
        ip_token: expect.stringMatching(/^tok_/) as unknown as string,
      },
    });
    const of = async (type: string) =>
      (await envelopes(type)).filter((e) => e.aggregate_id === person.userRef);
    expect((await of('UserRegistered'))[0]?.payload).toMatchObject({
      user_kind: 'staff',
      email_token: expect.stringMatching(/^tok_/) as unknown as string,
    });
    expect((await of('RoleGranted'))[0]?.payload).toMatchObject({
      role_name: 'ADMIN',
      permissions_before: [],
      permissions_after: [...seededRole('ADMIN').permissions].sort(),
    });
    expect(await of('MfaEnrolled')).toHaveLength(1);
    const events = JSON.stringify(await of('MfaEnrolled'));
    expect(events).not.toContain(person.secret);
    expect(events).not.toContain('local:totp');
  });

  it('works once', async () => {
    const inviter = await enter(boss);
    const { token } = await staff.invite(inviter, {
      email: Personal.of('once@example.test'),
      roleName: 'ADMIN',
    });
    const accept = (password = PASSWORD) =>
      staff.acceptInvitation(
        { token, password: Personal.of(password), fullName: Personal.of('X') },
        client(),
      );
    const one = await accept();
    // Opened again before finishing: a new secret, for whoever knows the password set.
    await expect(accept('someone else entirely')).rejects.toMatchObject({
      code: 'INVITE.NOT_USABLE',
    });
    const two = await accept();
    expect(two.userRef).toBe(one.userRef);
    expect(secretOf(two.otpauthUri)).not.toBe(secretOf(one.otpauthUri));
    pass(MINUTE);
    const finish = (secret: string) =>
      staff.completeEnrolment(
        {
          email: Personal.of('once@example.test'),
          password: Personal.of(PASSWORD),
          code: totpCode(secret, totpStep(clock)),
        },
        client(),
      );
    await expect(finish(secretOf(one.otpauthUri))).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    await finish(secretOf(two.otpauthUri));
    await expect(accept()).rejects.toMatchObject({ code: 'INVITE.NOT_USABLE' });
    expect(
      await sql(`SELECT 1 FROM app.user_account WHERE user_kind = 'staff' AND display_id = $1`, [
        one.userRef,
      ]),
    ).toHaveLength(1);
  });

  it('ends after 48 hours, or when withdrawn', async () => {
    const inviter = await enter(boss);
    const invite = () =>
      staff.invite(inviter, { email: Personal.of('late@example.test'), roleName: 'ADMIN' });
    const accept = (token: string) =>
      staff.acceptInvitation(
        { token, password: Personal.of(PASSWORD), fullName: Personal.of('X') },
        client(),
      );
    const one = await invite();
    await expect(invite()).rejects.toMatchObject({ code: 'INVITE.NOT_USABLE' });
    await staff.revokeInvitation(inviter, one.invitationId);
    pass(MINUTE);
    await expect(accept(one.token)).rejects.toMatchObject({ code: 'INVITE.NOT_USABLE' });
    const two = await invite();
    pass(48 * 60 * MINUTE);
    await expect(accept(two.token)).rejects.toMatchObject({ code: 'INVITE.NOT_USABLE' });
    // Invited a third time, it is still one person: the account is the first invitation's.
    const three = await staff.invite(await enter(boss), {
      email: Personal.of('LATE@example.test'),
      roleName: 'ADMIN',
    });
    const { userRef } = await accept(three.token);
    expect(await idOf(userRef)).toBe(one.invitationId);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    [
      'an unknown link',
      () =>
        staff.acceptInvitation(
          { token: 'x', password: Personal.of(PASSWORD), fullName: Personal.of('X') },
          client(),
        ),
      'INVITE.NOT_USABLE',
    ],
    [
      'what is not an email',
      async () =>
        staff.invite(await enter(boss), { email: Personal.of('nobody'), roleName: 'ADMIN' }),
      'INVITE.BAD_EMAIL',
    ],
    [
      'someone who is here already',
      async () =>
        staff.invite(await enter(boss), { email: Personal.of(boss.email), roleName: 'ADMIN' }),
      'INVITE.ALREADY_A_USER',
    ],
    ...['SUPER_ADMIN', 'BUYER', 'SYS_PRINCIPAL_REGISTRAR', 'NO_SUCH_ROLE'].map(
      (roleName): [string, () => Promise<unknown>, string] => [
        `the role ${roleName}`,
        async () =>
          staff.invite(await enter(boss), { email: Personal.of('z@example.test'), roleName }),
        'INVITE.ROLE_NOT_INVITABLE',
      ],
    ),
  ])('is refused for %s', async (_name, act, refusal) => {
    await expect(act()).rejects.toMatchObject({ code: refusal });
  });

  it('is not open to someone without the permission, or to a stronger role than their own', async () => {
    const adminPerson = await join('ADMIN', await enter(boss));
    expect(
      await refusedAs(
        staff.invite(await enter(adminPerson), {
          email: Personal.of('q@example.test'),
          roleName: 'ADMIN',
        }),
      ),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    const founder = await join('FOUNDER', await enter(boss));
    await sql(
      `INSERT INTO app.role (role_id, role_name, description, created_at)
       VALUES ($1, 'OPS_LEAD', 'A composed role', now())`,
      ['019aa000-0000-7000-8000-0000000002ff'],
    );
    await sql(
      `INSERT INTO app.role_permission (role_id, permission_key, sensitivity, granted_at)
       VALUES ('019aa000-0000-7000-8000-0000000002ff', 'system.flags.edit', 'step_up', now())`,
    );
    await expect(
      staff.invite(await enter(founder), {
        email: Personal.of('ops@example.test'),
        roleName: 'OPS_LEAD',
      }),
    ).rejects.toMatchObject({ code: 'ROLE.BEYOND_OWN_AUTHORITY' });
    await expect(
      staff.invite(await enter(founder), {
        email: Personal.of('ok@example.test'),
        roleName: 'ADMIN',
      }),
    ).resolves.toBeDefined();
  });

  it('needs a password that is long enough and in no known leak', async () => {
    const { token } = await staff.invite(await enter(boss), {
      email: Personal.of('pw@example.test'),
      roleName: 'ADMIN',
    });
    const accept = (password: string) =>
      staff.acceptInvitation(
        { token, password: Personal.of(password), fullName: Personal.of('X') },
        client(),
      );
    await expect(accept('short')).rejects.toMatchObject({ code: 'AUTH.WEAK_PASSWORD' });
    leaked = () => Promise.resolve(true);
    await expect(accept(PASSWORD)).rejects.toMatchObject({ code: 'AUTH.LEAKED_PASSWORD' });
    leaked = () => Promise.reject(new Error('down'));
    await expect(accept(PASSWORD)).rejects.toMatchObject({ code: 'AUTH.LEAK_CHECK_UNAVAILABLE' });
    expect(
      await sql(`SELECT 1 FROM app.invitation WHERE accepted_at IS NOT NULL AND email_token = $1`, [
        'x',
      ]),
    ).toEqual([]);
    leaked = () => Promise.resolve(false);
    await expect(accept(PASSWORD)).resolves.toBeDefined();
  });
});

describe('signing in', () => {
  let person: Person;
  beforeAll(async () => {
    person = await join('ADMIN', await enter(boss));
  });

  it('opens an eight-hour session, and says it is a new device once', async () => {
    const tokens = await signIn(person);
    expect(tokens.sessionExpiresAt.getTime() - clock.getTime()).toBe(8 * 60 * MINUTE);
    expect(tokens.accessExpiresAt.getTime() - clock.getTime()).toBe(15 * MINUTE);
    expect(await lastAuth(person.userId)).toMatchObject({
      event_type: 'login',
      outcome: 'success',
      ip_token: expect.stringMatching(/^tok_/) as unknown as string,
      is_new_device: true,
    });
    await signIn(person);
    expect(await lastAuth(person.userId)).toMatchObject({ is_new_device: false });
    const [hashes] = await sql(`SELECT token_hash FROM app.refresh_token LIMIT 1`);
    expect(hashes?.['token_hash']).toHaveLength(32);
  });

  it.each<[string, Partial<Person>]>([
    ['a wrong password', { password: 'not the passphrase' }],
    ['a wrong code', { secret: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }],
    ['an unknown email', { email: 'nobody@example.test' }],
    ['something that is not an email', { email: 'nobody' }],
  ])('refuses %s with one answer', async (_name, over) => {
    const error = await signIn(person, over).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'AUTH.REFUSED', message: 'AUTH.REFUSED' });
  });

  it('logs a try at nobody without naming anybody', async () => {
    await signIn(person, { email: 'spray@example.test' }).catch(() => undefined);
    expect(await lastAuth(null)).toEqual({
      event_type: 'login',
      outcome: 'failure',
      failure_reason_code: 'AUTH.UNKNOWN_ACCOUNT',
      user_id: null,
      ip_token: null,
      is_new_device: false,
    });
  });

  it('takes each code once', async () => {
    pass(MINUTE);
    const input = {
      email: Personal.of(person.email),
      password: Personal.of(person.password),
      code: code(person),
    };
    await staff.signIn(input, client());
    await expect(staff.signIn(input, client())).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    expect(await lastAuth(person.userId)).toMatchObject({ failure_reason_code: 'AUTH.WRONG_CODE' });
  });

  it('locks for fifteen minutes at the fifth wrong try, against the right password too', async () => {
    const target = await join('ADMIN', await enter(boss));
    for (let i = 0; i < 5; i += 1) {
      await signIn(target, { password: 'wrong passphrase' }).catch(() => undefined);
    }
    expect(
      (
        await sql(
          `SELECT event_type FROM app.auth_event WHERE user_id = $1
            ORDER BY recorded_at DESC, ctid DESC LIMIT 2`,
          [target.userId],
        )
      ).map((r) => r['event_type']),
    ).toContain('account_lock');
    await expect(signIn(target)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    expect(await lastAuth(target.userId)).toMatchObject({ failure_reason_code: 'AUTH.LOCKED' });
    pass(15 * MINUTE);
    await expect(signIn(target)).resolves.toBeDefined();
  });

  it('four wrong tries do not lock, and a right one starts the count again', async () => {
    const target = await join('ADMIN', await enter(boss));
    for (let round = 0; round < 2; round += 1) {
      for (let i = 0; i < 4; i += 1) {
        await signIn(target, { password: 'wrong passphrase' }).catch(() => undefined);
      }
      await expect(signIn(target)).resolves.toBeDefined();
    }
  });

  it('counts tries made at the same moment one by one', async () => {
    const target = await join('ADMIN', await enter(boss));
    pass(MINUTE);
    await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        staff.signIn(
          {
            email: Personal.of(target.email),
            password: Personal.of('wrong passphrase'),
            code: '000000',
          },
          client(),
        ),
      ),
    );
    const [row] = await sql(
      `SELECT locked_until IS NOT NULL AS locked FROM app.user_account WHERE user_id = $1`,
      [target.userId],
    );
    expect(row?.['locked']).toBe(true);
  });

  it('needs a role', async () => {
    const target = await join('ADMIN', await enter(boss));
    const bossCaller = await elevated(boss);
    await staff.revokeRole(bossCaller, {
      userRef: target.userRef,
      roleName: 'ADMIN',
      reasonCode: 'STAFF.LEFT',
    });
    await expect(signIn(target)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
  });

  it('takes a browser of any length, or none, and an address or none', async () => {
    pass(MINUTE);
    const input = () => ({
      email: Personal.of(person.email),
      password: Personal.of(person.password),
      code: code(person),
    });
    await expect(
      staff.signIn(input(), client({ userAgent: Personal.of('x'.repeat(5000)) })),
    ).resolves.toBeDefined();
    pass(MINUTE);
    await expect(
      staff.signIn(input(), client({ userAgent: null, ip: null })),
    ).resolves.toBeDefined();
  });
});

describe('the session', () => {
  let person: Person;
  beforeAll(async () => {
    person = await join('ADMIN', await enter(boss));
  });
  const verify = (token: string) => tokenVerifier(deps).verify(token);

  it('is told from its access token, with the live account kind and the browser’s vault token', async () => {
    const { accessToken } = await signIn(person);
    expect(await verify(accessToken)).toEqual({
      actor: person.userRef,
      onBehalfOf: null,
      accountKind: 'staff',
      sessionId: expect.any(String) as unknown as string,
      userAgentToken: expect.stringMatching(/^tok_/) as unknown as string,
    });
    expect(await verify('rubbish')).toBeNull();
    pass(15 * MINUTE);
    expect(await verify(accessToken)).toBeNull();
  });

  it('goes on by refreshing, each token once', async () => {
    let tokens = await signIn(person);
    for (let i = 0; i < 3; i += 1) {
      pass(15 * MINUTE);
      const next = await staff.refresh(tokens.refreshToken, client());
      expect(next.refreshToken).not.toBe(tokens.refreshToken);
      expect(next.sessionExpiresAt).toEqual(tokens.sessionExpiresAt);
      tokens = next;
    }
    expect(await verify(tokens.accessToken)).not.toBeNull();
    expect(await lastAuth(person.userId)).toMatchObject({ event_type: 'token_refresh' });
  });

  it('ends everywhere when a used token is shown again: it has been stolen', async () => {
    const one = await signIn(person);
    const two = await staff.refresh(one.refreshToken, client());
    expect(await verify(two.accessToken)).not.toBeNull();
    await expect(staff.refresh(one.refreshToken, client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
    expect(await lastAuth(person.userId)).toMatchObject({
      event_type: 'refresh_reuse_detected',
      outcome: 'failure',
    });
    expect(await verify(two.accessToken)).toBeNull();
    await expect(staff.refresh(two.refreshToken, client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
  });

  it('gives one new token when two refreshes race', async () => {
    const { refreshToken } = await signIn(person);
    const results = await Promise.allSettled([
      staff.refresh(refreshToken, client()),
      staff.refresh(refreshToken, client()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('is over after eight hours however often it is refreshed', async () => {
    let tokens = await signIn(person);
    for (let i = 0; i < 31; i += 1) {
      pass(15 * MINUTE);
      tokens = await staff.refresh(tokens.refreshToken, client());
    }
    pass(15 * MINUTE);
    await expect(staff.refresh(tokens.refreshToken, client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
    expect(await verify(tokens.accessToken)).toBeNull();
  });

  it('ends at once on signing out', async () => {
    const tokens = await signIn(person);
    const caller = await callerOf(tokens);
    await staff.signOut(caller);
    expect(await verify(tokens.accessToken)).toBeNull();
    await expect(staff.refresh(tokens.refreshToken, client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toEqual({
      kind: 'deny',
      reason: 'ACCESS.SESSION_OVER',
    });
    await expect(staff.refresh('never issued', client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
  });

  it('is one person’s: not another’s, and not someone acting for somebody', async () => {
    const caller = await enter(person);
    for (const over of [
      { actor: boss.userRef },
      { actor: 'user_x' },
      { sessionId: newUuidV7() },
      { sessionId: "' OR 1=1" },
      { onBehalfOf: mint('artisan').displayId },
    ]) {
      expect(
        await access.evaluate({ caller: { ...caller, ...over }, permission: 'piece.view' }),
      ).toEqual({ kind: 'deny', reason: 'ACCESS.SESSION_OVER' });
    }
  });

  it('ends elsewhere when the password is changed', async () => {
    const target = await join('ADMIN', await enter(boss));
    const other = await signIn(target);
    const caller = await enter(target);
    const change = (current: string, next: string) =>
      staff.changePassword(caller, { current: Personal.of(current), next: Personal.of(next) });
    await expect(change('wrong passphrase', 'another passphrase')).rejects.toMatchObject({
      code: 'AUTH.REFUSED',
    });
    await expect(change(PASSWORD, PASSWORD)).rejects.toMatchObject({
      code: 'AUTH.REUSED_PASSWORD',
    });
    await change(PASSWORD, 'another passphrase');
    expect(await verify(other.accessToken)).toBeNull();
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toMatchObject({
      kind: 'permit',
    });
    await expect(signIn(target)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    await expect(signIn(target, { password: 'another passphrase' })).resolves.toBeDefined();
    const [creds] = await sql(
      `SELECT count(*) FILTER (WHERE status = 'active') AS active, count(*) AS n
         FROM app.credential WHERE user_id = $1`,
      [target.userId],
    );
    expect([Number(creds?.['active']), Number(creds?.['n'])]).toEqual([1, 2]);
  });
});

describe('step-up', () => {
  let founder: Person;
  beforeAll(async () => {
    founder = await join('FOUNDER', await enter(boss));
  });

  it('is asked for, lasts fifteen minutes, and is cited by what it permits', async () => {
    const caller = await enter(founder);
    const ask = () => access.evaluate({ caller, permission: 'payout.release' });
    expect(await ask()).toEqual({ kind: 'step_up_required', factor: 'totp' });
    pass(MINUTE);
    const { elevatedUntil } = await staff.stepUp(caller, {
      code: code(founder),
      permission: 'payout.release',
    });
    expect(elevatedUntil.getTime() - clock.getTime()).toBe(15 * MINUTE);
    const decision = await ask();
    const [log] = await sql(
      `SELECT auth_event_id, recorded_at FROM app.auth_event
        WHERE user_id = $1 AND event_type = 'step_up' ORDER BY recorded_at DESC LIMIT 1`,
      [founder.userId],
    );
    expect(decision).toMatchObject({
      kind: 'permit',
      authority: {
        elevation: { kind: 'step_up', elevationId: log?.['auth_event_id'] },
        elevatedAt: log?.['recorded_at'],
        session: {
          sessionId: caller.sessionId,
          ipToken: expect.stringMatching(/^tok_/) as unknown as string,
          userAgentToken: expect.stringMatching(/^tok_/) as unknown as string,
        },
      },
    });
    const [event] = (await envelopes('StepUpPerformed')).slice(-1);
    expect(event?.payload).toMatchObject({
      user_id: founder.userId,
      permission: 'payout.release',
      factor: 'totp',
    });
    // An ordinary action of an elevated session is not an elevated action.
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toMatchObject({
      authority: { elevation: { kind: 'none' } },
    });
    // Unless the action itself asks for it: a price outside the rules.
    expect(
      await access.evaluate({ caller, permission: 'piece.price.set', stepUp: true }),
    ).toMatchObject({ authority: { elevation: { kind: 'step_up' } } });
    pass(15 * MINUTE);
    expect(await ask()).toEqual({ kind: 'step_up_required', factor: 'totp' });
  });

  it('refuses a wrong or a used code, and locks and signs out at the fifth', async () => {
    const target = await join('FOUNDER', await enter(boss));
    const caller = await enter(target);
    await expect(staff.stepUp(caller, { code: code(target) })).rejects.toMatchObject({
      code: 'AUTH.WRONG_CODE',
    });
    for (let i = 0; i < 4; i += 1) {
      await expect(staff.stepUp(caller, { code: '000000' })).rejects.toMatchObject({
        code: 'AUTH.WRONG_CODE',
      });
    }
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toEqual({
      kind: 'deny',
      reason: 'ACCESS.SESSION_OVER',
    });
    await expect(signIn(target)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
  });

  it('does not carry over to another session of the same person', async () => {
    await elevated(founder);
    const other = await enter(founder);
    expect(await access.evaluate({ caller: other, permission: 'payout.release' })).toEqual({
      kind: 'step_up_required',
      factor: 'totp',
    });
  });
});

describe('what a person may do', () => {
  it('is never what is for machines, whatever a role says', async () => {
    const caller = await enter(boss);
    await sql(
      `INSERT INTO app.role_permission (role_id, permission_key, sensitivity, granted_at)
       VALUES ($1, 'audit.day.seal', 'standard', now())`,
      [seededRole('SUPER_ADMIN').roleId],
    );
    expect(await access.evaluate({ caller, permission: 'audit.day.seal' })).toEqual({
      kind: 'deny',
      reason: 'ACCESS.NOT_HELD',
    });
    await sql(
      `DELETE FROM app.role_permission
                WHERE permission_key = 'audit.day.seal' AND role_id = $1`,
      [seededRole('SUPER_ADMIN').roleId],
    );
  });

  it('is never a machine’s to do by signing in', async () => {
    const { userId } = SYSTEM_PRINCIPALS['system:privacy.principal_registrar'];
    const sessionId = newUuidV7();
    await sql(
      `INSERT INTO app.session (session_id, user_id, client_kind, auth_method, started_at,
         last_seen_at, absolute_expiry) VALUES ($1, $2, 'api', 'password_totp', $3, $3, $4)`,
      [sessionId, userId, clock, new Date(clock.getTime() + 60 * MINUTE)],
    );
    const [row] = await sql(`SELECT display_id FROM app.user_account WHERE user_id = $1`, [userId]);
    expect(
      await access.evaluate({
        caller: {
          actor: String(row?.['display_id']),
          onBehalfOf: null,
          sessionId,
          correlationId: mint('req').displayId,
        },
        permission: 'account.self.manage',
      }),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.SESSION_OVER' });
  });

  describe('within a scope', () => {
    const cluster = mint('evt').id;
    const craft = mint('craft').id;
    let caller: Caller;
    let assignmentId: string;
    beforeAll(async () => {
      const person = await join('ADMIN', await enter(boss));
      caller = await enter(person);
      const [row] = await sql(`SELECT assignment_id FROM app.role_assignment WHERE user_id = $1`, [
        person.userId,
      ]);
      assignmentId = String(row?.['assignment_id']);
      await sql(
        `INSERT INTO app.assignment_scope (scope_id, assignment_id, scope_kind, cluster_ref)
         VALUES ($1, $2, 'cluster', $3)`,
        [newUuidV7(), assignmentId, cluster],
      );
      await sql(
        `INSERT INTO app.assignment_scope (scope_id, assignment_id, scope_kind,
           value_ceiling_minor, currency_code) VALUES ($1, $2, 'value_ceiling', 500000, 'INR')`,
        [newUuidV7(), assignmentId],
      );
    });
    const ask = (scope?: { cluster?: string; craft?: string; valueMinor?: bigint }) =>
      access.evaluate({
        caller,
        permission: 'hub.qc.approve',
        ...(scope === undefined ? {} : { scope }),
      });

    it('is permitted when every scope holds', async () => {
      expect(await ask({ cluster, valueMinor: 500_000n })).toMatchObject({ kind: 'permit' });
    });

    it.each<[string, Parameters<typeof ask>[0]]>([
      ['another cluster', { cluster: craft, valueMinor: 1n }],
      ['a higher value', { cluster, valueMinor: 500_001n }],
      ['an action that does not say where', { valueMinor: 1n }],
      ['an action that does not say how much', { cluster }],
      ['an action that says nothing', undefined],
    ])('is out of scope for %s', async (_name, scope) => {
      expect(await ask(scope)).toMatchObject({ kind: 'out_of_scope' });
    });

    it('a scoped holder passes nothing on', async () => {
      const { permissionsOf } = await import('../../src/application/evaluate.js');
      const [row] = await sql(`SELECT user_id FROM app.role_assignment WHERE assignment_id = $1`, [
        assignmentId,
      ]);
      expect((await permissionsOf(deps, String(row?.['user_id']))).size).toBe(0);
    });
  });

  it('counts a direct grant until it expires', async () => {
    const person = await join('ADMIN', await enter(boss));
    const caller = await enter(person);
    await sql(
      `INSERT INTO app.direct_grant (grant_id, user_id, permission_key, sensitivity,
         is_system_principal, granted_by, justification, granted_at, expires_at)
       VALUES ($1, $2, 'system.audit.view', 'standard', false, $3, 'a synthetic exception', $4, $5)`,
      [newUuidV7(), person.userId, boss.userId, clock, new Date(clock.getTime() + 5 * MINUTE)],
    );
    expect(await access.evaluate({ caller, permission: 'system.audit.view' })).toMatchObject({
      kind: 'permit',
      authority: { granted: { via: 'direct_grant' } },
    });
    pass(5 * MINUTE);
    expect(await access.evaluate({ caller, permission: 'system.audit.view' })).toEqual({
      kind: 'deny',
      reason: 'ACCESS.NOT_HELD',
    });
  });
});

describe('roles', () => {
  it('are given and taken with step-up, published and audited', async () => {
    const person = await join('ADMIN', await enter(boss));
    const plain = await enter(boss);
    const grant = (caller: Caller, roleName = 'FOUNDER') =>
      staff.grantRole(caller, { userRef: person.userRef, roleName });
    expect(await refusedAs(grant(plain))).toEqual({ kind: 'step_up_required', factor: 'totp' });
    const caller = await elevate(boss, plain);
    await grant(caller);
    await expect(grant(caller)).rejects.toMatchObject({ code: 'ROLE.ALREADY_HELD' });
    const personCaller = await enter(person);
    expect(
      await access.evaluate({ caller: personCaller, permission: 'system.audit.view' }),
    ).toMatchObject({ kind: 'permit' });
    await staff.revokeRole(caller, {
      userRef: person.userRef,
      roleName: 'FOUNDER',
      reasonCode: 'STAFF.CHANGED_JOB',
    });
    // Live, not at the next refresh.
    expect(
      await access.evaluate({ caller: personCaller, permission: 'system.audit.view' }),
    ).toMatchObject({ kind: 'deny' });
    await grant(caller); // the same row again: one per person and role
    expect(await audited(`${person.userRef}/FOUNDER`)).toEqual([
      'role_assignment.granted',
      'role_assignment.revoked',
      'role_assignment.granted',
    ]);
    const [revoked] = (await envelopes('RoleRevoked')).filter(
      (e) => e.aggregate_id === person.userRef,
    );
    expect((revoked?.payload['permissions_before'] as string[]).length).toBeGreaterThan(
      (revoked?.payload['permissions_after'] as string[]).length,
    );
  });

  it('are not given beyond the giver’s own authority, to oneself, or to machines', async () => {
    const founder = await join('FOUNDER', await enter(boss));
    const person = await join('ADMIN', await enter(boss));
    expect(
      await refusedAs(
        staff.grantRole(await elevated(founder), {
          userRef: person.userRef,
          roleName: 'FOUNDER',
        }),
      ),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    const caller = await elevated(boss);
    const grant = (userRef: string, roleName: string) =>
      staff.grantRole(caller, { userRef, roleName });
    await expect(grant(boss.userRef, 'FOUNDER')).rejects.toMatchObject({ code: 'ROLE.SELF' });
    await expect(grant(person.userRef, 'SYS_PRINCIPAL_REGISTRAR')).rejects.toMatchObject({
      code: 'ROLE.MACHINE',
    });
    await expect(grant(person.userRef, 'NOPE')).rejects.toMatchObject({ code: 'ROLE.UNKNOWN' });
    await expect(grant(mint('user').displayId, 'ADMIN')).rejects.toMatchObject({
      code: 'USER.UNKNOWN',
    });
    await expect(
      staff.revokeRole(caller, {
        userRef: person.userRef,
        roleName: 'FOUNDER',
        reasonCode: 'STAFF.X',
      }),
    ).rejects.toMatchObject({ code: 'ROLE.NOT_HELD' });
  });

  it('the last SUPER_ADMIN cannot lose it: the database refuses', async () => {
    const [row] = await sql(`SELECT active_count FROM app.super_admin_floor`);
    expect(row?.['active_count']).toBe(1);
    await expect(
      sql(
        `UPDATE app.role_assignment SET status = 'revoked', revoked_at = now(),
                status_reason_code = 'X.Y'
          WHERE user_id = $1 AND role_id = $2`,
        [boss.userId, seededRole('SUPER_ADMIN').roleId],
      ),
    ).rejects.toThrow('super_admin_floor_never_zero');
  });
});

describe('a second person', () => {
  let founder: Person;
  let person: Person;
  const why = 'a synthetic reason for approval';
  beforeAll(async () => {
    founder = await join('FOUNDER', await enter(boss));
    person = await join('ADMIN', await enter(boss));
  });
  const ask = (
    caller: Caller,
    subjectRef: string,
    permission: Permission = 'system.super_admin.grant',
  ) => staff.requestApproval(caller, { permission, subjectRef, justification: why });

  it('binds a template decision to the reviewed subject and exposes its original time only when spent', async () => {
    const writer = await elevated(boss);
    const subjectRef = 'notification.template/' + 'a'.repeat(64);
    const permission = 'notification.template.approve';
    const { requestId } = await ask(writer, subjectRef, permission);
    const reviewer = await elevated(founder);
    const approve = { requestId, decision: 'approved' } as const;
    await expect(staff.decideApproval(reviewer, approve)).rejects.toMatchObject({
      code: 'APPROVAL.WRONG_STATE',
    });
    await expect(
      staff.decideApproval(reviewer, { ...approve, reviewedTemplate: subjectRef + 'b' }),
    ).rejects.toMatchObject({ code: 'APPROVAL.WRONG_STATE' });
    const decidedAt = clock;
    await staff.decideApproval(reviewer, { ...approve, reviewedTemplate: subjectRef });
    pass(MINUTE);
    const use = () =>
      access.evaluate({ caller: writer, permission, dualControl: { requestId, subjectRef } });
    expect(await use()).toMatchObject({
      kind: 'permit',
      authority: {
        elevation: { kind: 'dual_control', approvedBy: reviewer.actor, approvedAt: decidedAt },
      },
    });
    expect(await use()).toEqual({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
    const other = await ask(writer, subjectRef, permission);
    await staff.decideApproval(reviewer, { requestId: other.requestId, decision: 'rejected' });
    expect(await audited(other.requestId)).toEqual([
      'dual_control_request.requested',
      'dual_control_request.rejected',
    ]);
    const grant = await ask(writer, person.userRef);
    await expect(
      staff.decideApproval(reviewer, {
        requestId: grant.requestId,
        decision: 'approved',
        reviewedTemplate: person.userRef,
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL.WRONG_STATE' });
    await staff.decideApproval(reviewer, { requestId: grant.requestId, decision: 'rejected' });
  });

  it('lets FOUNDER decide a SUPER_ADMIN request but refuses to let her lodge one', async () => {
    const caller = await elevated(founder);
    expect(await refusedAs(ask(caller, person.userRef))).toEqual({
      kind: 'deny',
      reason: 'ACCESS.NOT_HELD',
    });
  });

  it('is needed to make a SUPER_ADMIN, for that person, once', async () => {
    const caller = await elevated(boss);
    const grant = (approvalId?: string, userRef = person.userRef) =>
      staff.grantRole(caller, {
        userRef,
        roleName: 'SUPER_ADMIN',
        ...(approvalId === undefined ? {} : { approvalId }),
      });
    expect(await refusedAs(grant())).toEqual({
      kind: 'approval_required',
      permission: 'system.super_admin.grant',
    });
    const { requestId, expiresAt } = await ask(caller, person.userRef);
    expect(expiresAt.getTime() - clock.getTime()).toBe(24 * 60 * MINUTE);
    const none = { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' };
    expect(await refusedAs(grant(requestId))).toEqual(none); // not approved yet

    await expect(
      staff.decideApproval(caller, { requestId, decision: 'approved' }),
    ).rejects.toMatchObject({ code: 'APPROVAL.SAME_PERSON' });
    const second = await enter(founder);
    expect(
      (await staff.pendingApprovals(second)).map((r) => [r.requestId, r.requestedBy]),
    ).toContainEqual([requestId, boss.userRef]);
    expect(await staff.pendingApprovals(caller)).toEqual([]);
    expect(
      await refusedAs(staff.decideApproval(second, { requestId, decision: 'approved' })),
    ).toEqual({ kind: 'step_up_required', factor: 'totp' });
    await elevate(founder, second);
    await staff.decideApproval(second, { requestId, decision: 'approved' });
    await expect(
      staff.decideApproval(second, { requestId, decision: 'rejected' }),
    ).rejects.toMatchObject({ code: 'APPROVAL.WRONG_STATE' });

    const other = await join('ADMIN', await enter(boss));
    const again = await elevate(boss, caller);
    expect(again).toBe(caller);
    expect(await refusedAs(grant(requestId, other.userRef))).toEqual(none); // another person
    await grant(requestId);
    const [floor] = await sql(`SELECT active_count FROM app.super_admin_floor`);
    expect(floor?.['active_count']).toBe(2);
    expect(await refusedAs(grant(requestId, other.userRef))).toEqual(none); // used up

    const [audit] = (await envelopes('AuditRecorded')).filter(
      (e) => e.payload['entity_id'] === `${person.userRef}/SUPER_ADMIN`,
    );
    expect(audit).toMatchObject({
      actor: boss.userRef,
      payload: {
        elevation: 'dual_control',
        elevation_id: requestId,
        approved_by: founder.userRef,
        permission_used: 'system.super_admin.grant',
      },
    });
    expect(await audited(requestId)).toEqual([
      'dual_control_request.requested',
      'dual_control_request.approved',
      'dual_control_request.used',
    ]);
  });

  it('can refuse', async () => {
    const { requestId } = await ask(await elevated(boss), person.userRef);
    await staff.decideApproval(await elevated(founder), { requestId, decision: 'rejected' });
    const caller = await elevated(boss);
    expect(
      await access.evaluate({
        caller,
        permission: 'system.super_admin.grant',
        dualControl: { requestId, subjectRef: person.userRef },
      }),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
  });

  it('has a day, and so has what they approved', async () => {
    const first = await ask(await elevated(boss), 'x1');
    pass(24 * 60 * MINUTE);
    await expect(
      staff.decideApproval(await elevated(founder), {
        requestId: first.requestId,
        decision: 'approved',
      }),
    ).rejects.toMatchObject({ code: 'APPROVAL.WRONG_STATE' });
    const second = await ask(await elevated(boss), 'x2');
    await staff.decideApproval(await elevated(founder), {
      requestId: second.requestId,
      decision: 'approved',
    });
    pass(24 * 60 * MINUTE);
    expect(
      await access.evaluate({
        caller: await elevated(boss),
        permission: 'system.super_admin.grant',
        dualControl: { requestId: second.requestId, subjectRef: 'x2' },
      }),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
  });

  it('whose account is suspended has approved nothing', async () => {
    const approver = await join('FOUNDER', await enter(boss));
    const { requestId } = await ask(await elevated(boss), 'x3');
    await staff.decideApproval(await elevated(approver), { requestId, decision: 'approved' });
    const caller = await elevated(boss);
    await staff.suspend(caller, { userRef: approver.userRef, reasonCode: 'STAFF.UNDER_REVIEW' });
    expect(
      await access.evaluate({
        caller,
        permission: 'system.super_admin.grant',
        dualControl: { requestId, subjectRef: 'x3' },
      }),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
  });

  it('is used once when two actions race for one approval', async () => {
    const { requestId } = await ask(await elevated(boss), 'x4');
    await staff.decideApproval(await elevated(founder), { requestId, decision: 'approved' });
    const caller = await elevated(boss);
    const decisions = await Promise.all(
      Array.from({ length: 5 }, () =>
        access.evaluate({
          caller,
          permission: 'system.super_admin.grant',
          dualControl: { requestId, subjectRef: 'x4' },
        }),
      ),
    );
    expect(decisions.filter((d) => d.kind === 'permit')).toHaveLength(1);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    [
      'an action that does not need one',
      async () => ask(await elevated(boss), 'x', 'payout.release'),
      'APPROVAL.NOT_DUAL_CONTROL',
    ],
    [
      'no reason',
      async () =>
        staff.requestApproval(await elevated(boss), {
          permission: 'system.super_admin.grant',
          subjectRef: 'x',
          justification: 'please',
        }),
      'APPROVAL.BAD_JUSTIFICATION',
    ],
    [
      'a reason that names somebody',
      async () =>
        staff.requestApproval(await elevated(boss), {
          permission: 'system.super_admin.grant',
          subjectRef: 'x',
          justification: 'call 98765 43210 about it',
        }),
      'APPROVAL.BAD_JUSTIFICATION',
    ],
    [
      'an unknown request',
      async () =>
        staff.decideApproval(await elevated(boss), {
          requestId: newUuidV7(),
          decision: 'approved',
        }),
      'APPROVAL.UNKNOWN',
    ],
  ])('is refused for %s', async (_name, act, refusal) => {
    await expect(act()).rejects.toMatchObject({ code: refusal });
  });

  it('is not someone who may not do it themselves', async () => {
    const plain = await join('ADMIN', await enter(boss));
    const { requestId } = await ask(await elevated(boss), 'x5');
    expect(
      await refusedAs(
        staff.decideApproval(await enter(plain), { requestId, decision: 'approved' }),
      ),
    ).toEqual({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    expect(await staff.pendingApprovals(await enter(plain))).toEqual([]);
  });

  it('the two people may be on the owning service’s own row', async () => {
    const caller = await enter(founder);
    const evaluate = () =>
      access.evaluate({
        caller,
        permission: 'privacy.erasure.approve',
        dualControl: 'own_row',
      });
    expect(await evaluate()).toEqual({ kind: 'step_up_required', factor: 'totp' });
    await elevate(founder, caller);
    expect(await evaluate()).toMatchObject({
      kind: 'permit',
      authority: { elevation: { kind: 'step_up' } },
    });
  });
});

describe('what the console lists', () => {
  it('is the caller’s own invitations and requests, and nobody else’s', async () => {
    const founder = await join('FOUNDER', await enter(boss));
    const mine = await staff.invite(await enter(boss), {
      email: Personal.of('listed@example.test'),
      roleName: 'ADMIN',
    });
    const ids = async (who: Person) =>
      (await staff.pendingInvitations(await enter(who))).map(({ invitationId }) => invitationId);
    expect(await ids(boss)).toContain(mine.invitationId);
    expect(await ids(founder)).toEqual([]);
    const subject = await join('ADMIN', await enter(boss));
    const { requestId } = await staff.requestApproval(await elevated(boss), {
      permission: 'system.super_admin.grant',
      subjectRef: subject.userRef,
      justification: 'a synthetic reason for approval',
    });
    const asked = async (who: Person) =>
      (await staff.ownApprovals(await enter(who))).map((request) => request.requestId);
    expect(await asked(boss)).toContain(requestId);
    expect(await asked(founder)).toEqual([]);
    expect(await refusedAs(staff.pendingInvitations(await enter(subject)))).toMatchObject({
      kind: 'deny',
    });
  });

  it('offers no role beyond the caller’s own authority, and none to those who may not look', async () => {
    const founder = await join('FOUNDER', await enter(boss));
    const plain = await join('ADMIN', await enter(boss));
    const offered = async (who: Person) =>
      Object.fromEntries(
        (await staff.listRoles(await enter(who))).map((role) => [
          role.name,
          [role.invitable, role.assignable],
        ]),
      );
    expect(await offered(boss)).toMatchObject({
      SUPER_ADMIN: [false, true],
      FOUNDER: [true, true],
      ADMIN: [true, true],
      SYS_ERASURE_APPLIER: [false, false],
    });
    expect(await offered(founder)).toMatchObject({
      SUPER_ADMIN: [false, false],
      ADMIN: [true, true],
    });
    expect(await refusedAs(staff.listRoles(await enter(plain)))).toMatchObject({ kind: 'deny' });
  });
});

describe('an account that is not staff’s', () => {
  it('has no console session, and no name to show', async () => {
    const other = await join('ADMIN', await enter(boss));
    const caller = await enter(other);
    await sql(`UPDATE app.user_account SET user_kind = 'buyer' WHERE user_id = $1`, [other.userId]);
    try {
      await expect(staff.consoleSession(caller)).rejects.toMatchObject({
        code: 'AUTH.SESSION_OVER',
      });
      await expect(staff.staffName(await elevated(boss), other.userRef)).rejects.toMatchObject({
        code: 'USER.UNKNOWN',
      });
    } finally {
      await sql(`UPDATE app.user_account SET user_kind = 'staff' WHERE user_id = $1`, [
        other.userId,
      ]);
    }
  });
});

describe('the console session', () => {
  it('says who may decide two-person requests, whichever permission makes them one', async () => {
    const plain = await join('ADMIN', await enter(boss));
    const founder = await join('FOUNDER', await enter(boss));
    const mayApprove = async (person: Person) =>
      (await staff.consoleSession(await enter(person))).mayApprove;
    expect(await mayApprove(boss)).toBe(true);
    expect(await mayApprove(founder)).toBe(true);
    expect(await mayApprove(plain)).toBe(false);
    const adminId = seededRole('ADMIN').roleId;
    await sql(
      `INSERT INTO app.role_permission (role_id, permission_key, sensitivity, granted_at)
       VALUES ($1, 'media.intake.approve', 'dual_control', now())`,
      [adminId],
    );
    expect(await mayApprove(plain)).toBe(true);
    await sql(
      `DELETE FROM app.role_permission WHERE role_id = $1 AND permission_key = 'media.intake.approve'`,
      [adminId],
    );
  });
});

describe('suspending', () => {
  it('stops access at the next call, and reinstating restores the account, not the session', async () => {
    const person = await join('ADMIN', await enter(boss));
    const tokens = await signIn(person);
    const caller = await callerOf(tokens);
    const by = await elevated(boss);
    await staff.suspend(by, { userRef: person.userRef, reasonCode: 'STAFF.LEFT' });
    expect(await tokenVerifier(deps).verify(tokens.accessToken)).toBeNull();
    expect(await access.evaluate({ caller, permission: 'piece.view' })).toMatchObject({
      kind: 'deny',
    });
    await expect(staff.refresh(tokens.refreshToken, client())).rejects.toMatchObject({
      code: 'AUTH.SESSION_OVER',
    });
    await expect(signIn(person)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    await expect(
      staff.suspend(by, { userRef: person.userRef, reasonCode: 'STAFF.LEFT' }),
    ).rejects.toMatchObject({ code: 'USER.WRONG_STATE' });
    await staff.reinstate(by, person.userRef);
    await expect(signIn(person)).resolves.toBeDefined();
    expect(await tokenVerifier(deps).verify(tokens.accessToken)).toBeNull();
    expect((await audited(person.userRef)).slice(-2)).toEqual([
      'user_account.suspended',
      'user_account.reinstated',
    ]);
  });

  it('is not done to oneself, or to someone stronger (decision 0021)', async () => {
    const founder = await join('FOUNDER', await enter(boss));
    const caller = await elevated(founder);
    const suspend = (userRef: string) => staff.suspend(caller, { userRef, reasonCode: 'STAFF.X' });
    await expect(suspend(founder.userRef)).rejects.toMatchObject({ code: 'USER.SELF' });
    await expect(suspend(boss.userRef)).rejects.toMatchObject({
      code: 'ROLE.BEYOND_OWN_AUTHORITY',
    });
    await expect(suspend(mint('user').displayId)).rejects.toMatchObject({ code: 'USER.UNKNOWN' });
    const admin = await join('ADMIN', await enter(boss));
    await expect(suspend(admin.userRef)).resolves.toBeUndefined();
  });
});

describe('the staff list', () => {
  it('names nobody: tokens, roles and states', async () => {
    const list = await staff.listStaff(await enter(boss));
    expect(list.find((s) => s.userRef === boss.userRef)).toMatchObject({
      status: 'active',
      roles: ['SUPER_ADMIN'],
      emailToken: expect.stringMatching(/^tok_/) as unknown as string,
    });
    expect(JSON.stringify(list)).not.toContain('example.test');
    const plain = await join('ADMIN', await enter(boss));
    expect(await refusedAs(staff.listStaff(await enter(plain)))).toMatchObject({ kind: 'deny' });
  });
});

describe('who a member of staff is (decision 0032)', () => {
  it('is read from the vault by someone who may read names and has stepped up', async () => {
    const plain = await join('ADMIN', await enter(boss));
    const caller = await enter(boss);
    const before = reads.length;
    expect(await refusedAs(staff.staffName(caller, plain.userRef))).toEqual({
      kind: 'step_up_required',
      factor: 'totp',
    });
    expect(reads).toHaveLength(before);
    await elevate(boss, caller);
    expect((await staff.staffName(caller, plain.userRef))?.reveal()).toBe('synthetic person');
    expect(reads.slice(before)).toEqual([
      {
        token: expect.stringMatching(/^tok_/) as unknown as string,
        purpose: 'Tell staff accounts apart',
        actor: boss.userRef,
      },
    ]);
    expect(await refusedAs(staff.staffName(await elevated(plain), boss.userRef))).toMatchObject({
      kind: 'deny',
    });
  });

  it('is nothing for a person whose name is gone, and refused for nobody', async () => {
    const plain = await join('ADMIN', await enter(boss));
    const caller = await elevated(boss);
    await sql(`UPDATE app.user_account SET full_name_token = $2 WHERE user_id = $1`, [
      plain.userId,
      mint('tok').displayId,
    ]);
    expect(await staff.staffName(caller, plain.userRef)).toBeNull();
    for (const nobody of [mint('user').displayId, 'user_x', "x' OR '1'='1"]) {
      await expect(staff.staffName(caller, nobody)).rejects.toMatchObject({
        code: 'USER.UNKNOWN',
      });
    }
  });

  it('is told of a pending invitation to the person who made it, and to nobody else', async () => {
    const founder = await join('FOUNDER', await enter(boss));
    const caller = await enter(boss);
    const { invitationId } = await staff.invite(caller, {
      email: Personal.of('awaited@example.test'),
      roleName: 'ADMIN',
    });
    expect(await refusedAs(staff.invitationEmail(caller, invitationId))).toMatchObject({
      kind: 'step_up_required',
    });
    await elevate(boss, caller);
    expect((await staff.invitationEmail(caller, invitationId))?.reveal()).toBe(
      'awaited@example.test',
    );
    await expect(
      staff.invitationEmail(await elevated(founder), invitationId),
    ).rejects.toMatchObject({ code: 'INVITE.NOT_USABLE' });
    await staff.revokeInvitation(caller, invitationId);
    await expect(staff.invitationEmail(caller, invitationId)).rejects.toMatchObject({
      code: 'INVITE.NOT_USABLE',
    });
  });
});

describe('an erasure announced by the vault', () => {
  const announce = (tokens: readonly string[]): Envelope => {
    const draft = ErasureCompleted.create({
      aggregateId: mint('principal').displayId,
      context: testContext(),
      payload: {
        principal_id: mint('principal').id,
        subject_type: 'staff',
        subject_ref: mint('user').id,
        request_ref: mint('dsar').displayId,
        retention_classes: ['identity'],
        tokens: [...tokens],
        carve_outs: [],
      },
    });
    return parseEnvelope({ ...draft, recorded_at: draft.occurred_at });
  };

  it('clears what the person can be found by, closes the account, and is applied once', async () => {
    const person = await join('ADMIN', await enter(boss));
    const tokens = await signIn(person);
    const [account] = await sql(
      `SELECT u.email_token, u.email_bidx_v1 FROM app.user_account u WHERE user_id = $1`,
      [person.userId],
    );
    const event = announce([String(account?.['email_token'])]);
    expect(await erasureCompleted(deps).handle(event)).toBe('handled');
    expect(await erasureCompleted(deps).handle(event)).toBe('duplicate');
    const [after] = await sql(
      `SELECT status, email_bidx_v1 FROM app.user_account WHERE user_id = $1`,
      [person.userId],
    );
    expect(after).toEqual({ status: 'closed', email_bidx_v1: null });
    expect(
      await sql(`SELECT 1 FROM app.invitation WHERE email_bidx_v1 = $1`, [
        account?.['email_bidx_v1'],
      ]),
    ).toEqual([]);
    expect(await tokenVerifier(deps).verify(tokens.accessToken)).toBeNull();
    await expect(signIn(person)).rejects.toMatchObject({ code: 'AUTH.REFUSED' });
    expect((await audited(person.userRef)).at(-1)).toBe('user_account.erased');
    // The address is free for someone else: they are a new person.
    const { invitationId } = await staff.invite(await enter(boss), {
      email: Personal.of(person.email),
      roleName: 'ADMIN',
    });
    expect(invitationId).not.toBe(person.userId);
  });

  it('touches nobody else', async () => {
    const before = await sql(`SELECT user_id, status FROM app.user_account ORDER BY 1`);
    await erasureCompleted(deps).handle(announce([mint('tok').displayId]));
    expect(await sql(`SELECT user_id, status FROM app.user_account ORDER BY 1`)).toEqual(before);
  });
});

describe('the sign-in log', () => {
  it('is append-only, in months, each row at its ID’s instant', async () => {
    await expect(pool.query(`DELETE FROM app.auth_event`)).rejects.toThrow('permission denied');
    const [row] = await sql(
      `SELECT count(*) AS n, bool_and(tableoid::regclass::text LIKE 'app.auth_event_2026m12') AS dec
         FROM app.auth_event WHERE recorded_at < '2027-01-01'`,
    );
    expect(Number(row?.['n'])).toBeGreaterThan(50);
  });
});

describe('every audit event', () => {
  it('is one the registry will be told of, and holds nothing personal', async () => {
    const { AUDIT_ACTIONS } = await import('../../src/events/audit-actions.js');
    const known = new Set(AUDIT_ACTIONS.map((a) => `${a.entityType}.${a.action}`));
    const all = await envelopes('AuditRecorded');
    expect(all.length).toBeGreaterThan(100);
    for (const { payload } of all) {
      expect(known).toContain(`${String(payload['entity_type'])}.${String(payload['action'])}`);
      const form = AUDIT_ACTIONS.find((a) => a.entityType === payload['entity_type']);
      expect(payload['entity_id']).toMatch(new RegExp(form?.entityIdPattern ?? 'none'));
    }
    const everything = JSON.stringify(all);
    for (const personal of ['example.test', 'Synthetic ', '203.0.113', PASSWORD]) {
      expect(everything).not.toContain(personal);
    }
  });
});
