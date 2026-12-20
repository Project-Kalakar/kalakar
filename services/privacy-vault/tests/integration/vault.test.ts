import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createPool, transaction, type Pool } from '@kalakar/db';
import {
  OrderClosed,
  parseEnvelope,
  UserRegistered,
  type Envelope,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId, type Id, type Uuid } from '@kalakar/ids';
import type { AccessContract, Authority, Caller, Decision } from '@kalakar/permissions';
import { Personal, type Subject, type VaultContract } from '@kalakar/privacy';
import { mint, startPostgres, testContext, type TestPostgres } from '@kalakar/testing';
import { brokenLinks, noticeHash } from '../../src/application/consent.js';
import { mintPid } from '../../src/application/pid.js';
import { read } from '../../src/application/rights.js';
import { correct, tokenise } from '../../src/application/tokens.js';
import type { VaultDeps } from '../../src/application/deps.js';
import { privacyDesk } from '../../src/application/desk.js';
import { orderClosed, userRegistered } from '../../src/events/consumers.js';
import { awsKeys, keysFromEnv, type KeyProvider } from '../../src/infrastructure/keys/index.js';
import { checkReference, checkRegisters, seedRegisters } from '../../src/infrastructure/seed.js';
import { PRIVACY_VAULT } from '../../src/index.js';
import { vaultContract } from '../../src/module.js';

// Every person and value here is invented (plan §B14).
const DB = 'kalakar_vault';
let server: TestPostgres;
let pool: Pool;
let keys: KeyProvider;
let env: Record<string, string>;
let deps: VaultDeps;

const buyer = (): Subject => ({ type: 'buyer', ref: newId('user') });
const artisan = (): Subject => ({ type: 'artisan', ref: newId('artisan') });

const authority = (over: Partial<Authority> = {}): Authority => ({
  context: testContext(),
  permissionUsed: 'account.self.manage',
  granted: { via: 'role', roleId: newUuidV7() },
  elevation: { kind: 'none' },
  ...over,
});
const caller = (over: Partial<Caller> = {}): Caller => ({
  actor: mint('user').displayId,
  onBehalfOf: null,
  sessionId: newUuidV7(),
  correlationId: mint('req').displayId,
  ...over,
});

/** SVC-01's stand-in: permits what is asked, elevated, unless told otherwise. */
let decide: (permission: Authority['permissionUsed'], who: Caller) => Decision;
const permitted = (permission: Authority['permissionUsed'], who: Caller): Decision => ({
  kind: 'permit',
  authority: authority({
    context: testContext({ actor: who.actor, correlationId: who.correlationId }),
    permissionUsed: permission,
    elevation: { kind: 'step_up', elevationId: newUuidV7() },
    elevatedAt: new Date(),
  }),
});
const access: AccessContract = {
  evaluate: (request) => Promise.resolve(decide(request.permission, request.caller)),
};

beforeAll(async () => {
  server = await startPostgres(['DM-01']);
  const { host, port } = server.connection(DB, 'kalakar_vault_app');
  env = {
    KALAKAR_ENV: 'test',
    VAULT_KEYS: 'local',
    VAULT_LOCAL_MASTER_KEY: Buffer.alloc(32, 7).toString('base64'),
    KLK_PG_HOST: host,
    KLK_PG_PORT: port.toString(),
    KLK_PG_TRUST: 'true',
  };
  await PRIVACY_VAULT.seed?.({ env, auditActions: [] });
  pool = createPool(server.connection(DB, 'kalakar_vault_app'));
  keys = keysFromEnv(env);
  deps = { pool, keys, access: () => access };
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  decide = permitted;
});

const sql = (text: string, params: readonly unknown[] = []) => server.asSuperuser(DB, text, params);
const count = async (text: string, params: readonly unknown[] = []): Promise<number> =>
  Number((await sql(`SELECT count(*) AS n FROM ${text}`, params))[0]?.['n']);
const envelopes = async (eventType: string, aggregate?: string): Promise<Envelope[]> =>
  (
    await sql(
      `SELECT envelope FROM app.outbox
        WHERE event_type = $1 AND ($2::text IS NULL OR aggregate_id = $2)
        ORDER BY outbox_id`,
      [eventType, aggregate ?? null],
    )
  ).map((row) => parseEnvelope(row['envelope']));
const principalOf = async (subject: Subject): Promise<string> =>
  String(
    (
      await sql(
        `SELECT principal_id FROM app.principal WHERE subject_type = $1 AND subject_ref = $2`,
        [subject.type, subject.ref],
      )
    )[0]?.['principal_id'],
  );
const audits = async (entityId: string): Promise<string[]> =>
  (await envelopes('AuditRecorded'))
    .map((e) => e.payload)
    .filter((p) => p['entity_id'] === entityId)
    .map((p) => `${String(p['entity_type'])}.${String(p['action'])}`);

const store = (
  subject: Subject,
  tokenClass: Parameters<typeof tokenise>[2]['tokenClass'],
  value: string,
  service = 'SVC-01',
  given = authority(),
) => tokenise(deps, service, { subject, tokenClass, value: Personal.of(value), authority: given });

describe('the seed', () => {
  it('may be run again and changes nothing', async () => {
    const before = await sql(`SELECT * FROM app.cmk_register ORDER BY 1`);
    await PRIVACY_VAULT.seed?.({ env, auditActions: [] });
    expect(await sql(`SELECT * FROM app.cmk_register ORDER BY 1`)).toEqual(before);
    await expect(checkReference(pool)).resolves.toBeUndefined();
    await expect(checkRegisters(pool, keys)).resolves.toBeUndefined();
  });

  it('gives one active key per clock, one pepper and three normalisers', async () => {
    expect(await count(`app.retention_class`)).toBe(5);
    expect(await count(`app.cmk_register WHERE status = 'active'`)).toBe(5);
    expect(await count(`app.pepper_register WHERE status = 'active'`)).toBe(1);
    expect(await count(`app.normaliser_register WHERE status = 'active'`)).toBe(3);
  });

  it('limits gifting intake to issuing four token classes, with no read grant', async () => {
    expect(
      await sql(`SELECT token_class, retention_class, may_issue, may_detokenise
      FROM app.service_token_grant WHERE service_id='SVC-14' ORDER BY token_class`),
    ).toEqual(
      ['email', 'full_name', 'message_body', 'phone'].map((token_class) => ({
        token_class,
        retention_class: token_class === 'message_body' ? 'operational' : 'identity',
        may_issue: true,
        may_detokenise: false,
      })),
    );
  });

  it('writes no notice: the words are the lawyer’s', async () => {
    expect(await count(`app.consent_notice`)).toBe(0);
  });

  it('is done as the migrator: the application cannot write a grant', async () => {
    await expect(
      pool.query(`INSERT INTO app.service_token_grant VALUES ('SVC-01','email','identity')`),
    ).rejects.toThrow('permission denied');
  });

  it('a new year brings a new key, seals the old one, and old values still open', async () => {
    const subject = buyer();
    const { token } = await store(subject, 'full_name', 'Synthetic Old Year');
    const next = new Date('2031-01-01T00:00:00+05:30');
    await seedRegisters(pool, keys, env, next);
    expect(await count(`app.cmk_register WHERE status = 'active' AND vintage_year = 2031`)).toBe(5);
    expect(await count(`app.cmk_register WHERE status = 'sealed'`)).toBe(5);
    const later = buyer();
    await store(later, 'full_name', 'Synthetic New Year');
    const [row] = await sql(
      `SELECT c.vintage_year FROM app.principal_dek d JOIN app.cmk_register c USING (cmk_id)
        WHERE d.principal_id = $1`,
      [await principalOf(later)],
    );
    expect(row?.['vintage_year']).toBe(2031);
    expect(await store(subject, 'full_name', 'Synthetic Old Year')).toMatchObject({ token });
  });
});

describe('storing a value', () => {
  it('gives a token and, where the class can be searched, a code of 32 bytes', async () => {
    const subject = buyer();
    const email = await store(subject, 'email', 'Person.One@Example.test');
    expect(email.token).toMatch(/^tok_[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(email.bidx).toHaveLength(32);
    const ip = await store(subject, 'ip_address', '203.0.113.7');
    expect(ip.bidx).toBeNull();
  });

  it('keeps nothing readable anywhere in the database', async () => {
    const subject = buyer();
    await store(subject, 'email', 'findme.synthetic@example.test');
    await store(subject, 'ip_address', '198.51.100.77');
    const tables = await sql(
      `SELECT c.relname FROM pg_class c
        WHERE c.relnamespace = 'app'::regnamespace AND c.relkind IN ('r', 'p')
          AND NOT c.relispartition`,
    );
    expect(tables.length).toBeGreaterThan(20);
    for (const { relname } of tables) {
      const found = await sql(
        `SELECT 1 FROM app.${String(relname)} t
          WHERE t::text ILIKE '%findme.synthetic%' OR t::text LIKE '%198.51.100.77%'
             OR t::text ILIKE '%' || encode('findme.synthetic@example.test'::bytea, 'hex') || '%'`,
      );
      expect([relname, found]).toEqual([relname, []]);
    }
  });

  it('gives the same token for the same value, however it is typed', async () => {
    const subject = buyer();
    const one = await store(subject, 'phone', '98765 43210');
    expect(await store(subject, 'phone', '+919876543210')).toEqual(one);
    const ip = await store(subject, 'ip_address', '203.0.113.9');
    expect(await store(subject, 'ip_address', '203.0.113.9')).toEqual(ip);
    expect((await store(subject, 'ip_address', '203.0.113.10')).token).not.toBe(ip.token);
    expect((await store(buyer(), 'phone', '98765 43210')).token).not.toBe(one.token);
  });

  it('gives one token when the same value arrives ten times at once, for a new person', async () => {
    const subject = buyer();
    const all = await Promise.all(
      Array.from({ length: 10 }, () => store(subject, 'email', 'ten.times@example.test')),
    );
    expect(new Set(all.map(({ token }) => token)).size).toBe(1);
    expect(await count(`app.principal WHERE subject_ref = $1`, [subject.ref])).toBe(1);
    expect(
      await count(`app.principal_dek WHERE principal_id = $1`, [await principalOf(subject)]),
    ).toBe(1);
  });

  it('puts a value on the clock of the service that stores it', async () => {
    const subject = buyer();
    await store(subject, 'full_name', 'Synthetic Name', 'SVC-01');
    await store(subject, 'full_name', 'Synthetic Name', 'SVC-10');
    await store(subject, 'full_name', 'Synthetic Name', 'SVC-17');
    const rows = await sql(
      `SELECT retention_class FROM app.token_mapping WHERE principal_id = $1 ORDER BY 1`,
      [await principalOf(subject)],
    );
    expect(rows.map((row) => row['retention_class'])).toEqual([
      'financial',
      'identity',
      'operational',
    ]);
  });

  it('starts the seven-year clock at the first financial record, in India dates', async () => {
    const subject = buyer();
    const at = new Date('2026-12-03T20:00:00Z'); // 4 December in India
    await tokenise({ ...deps, now: () => at }, 'SVC-10', {
      subject,
      tokenClass: 'full_name',
      value: Personal.of('Synthetic Name'),
      authority: authority(),
    });
    const rows = await sql(
      `SELECT retention_class, shred_not_before::text AS d, origin FROM app.retention_binding
        WHERE principal_id = $1`,
      [await principalOf(subject)],
    );
    expect(rows).toEqual([
      { retention_class: 'financial', d: '2033-12-04', origin: 'first_token' },
    ]);
  });

  it('audits a person first seen, once, under what the caller was doing', async () => {
    const subject = buyer();
    const given = authority();
    await store(subject, 'email', 'audited@example.test', 'SVC-01', given);
    await store(subject, 'phone', '9876500000', 'SVC-01', given);
    const principalId = await principalOf(subject);
    const [event] = (await envelopes('AuditRecorded')).filter(
      (e) => e.actor === given.context.actor,
    );
    expect(event?.payload).toMatchObject({
      service_id: 'SVC-20',
      entity_type: 'principal',
      action: 'registered',
      permission_used: 'account.self.manage',
      after: { subject_type: 'buyer', status: 'active' },
    });
    expect(JSON.stringify(event)).not.toContain('example.test');
    expect(principalId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it.each<[string, string, Parameters<typeof tokenise>[2]['tokenClass'], string, string]>([
    ['a service with no grant', 'SVC-03', 'email', 'a@example.test', 'PRIVACY.NO_GRANT'],
    ['a class it may only read', 'SVC-13', 'bank_account', '1234', 'PRIVACY.NO_GRANT'],
    ['a malformed email', 'SVC-01', 'email', 'not an email', 'PRIVACY.BAD_VALUE'],
    ['a malformed phone', 'SVC-01', 'phone', '123', 'PRIVACY.BAD_VALUE'],
    ['an empty value', 'SVC-01', 'ip_address', '', 'PRIVACY.BAD_VALUE'],
    ['a value that is too long', 'SVC-01', 'ip_address', 'x'.repeat(65), 'PRIVACY.BAD_VALUE'],
  ])('refuses %s, without saying the value', async (_name, service, tokenClass, value, code) => {
    const attempt = store(buyer(), tokenClass, value, service);
    await expect(attempt).rejects.toMatchObject({ code });
    if (value !== '') {
      await expect(attempt).rejects.not.toThrow(new RegExp(value.slice(0, 8)));
    }
  });

  it('refuses any real person on the development keys', async () => {
    const real = authority({ context: testContext({ isSynthetic: false }) });
    await expect(store(buyer(), 'email', 'a@example.test', 'SVC-01', real)).rejects.toMatchObject({
      code: 'PRIVACY.REAL_DATA_ON_LOCAL_KEYS',
    });
    expect(await count(`app.principal WHERE NOT is_synthetic`)).toBe(0);
  });

  it('never mixes a real and a synthetic person', async () => {
    const subject = buyer();
    await store(subject, 'email', 'mix@example.test');
    const onKms: VaultDeps = { ...deps, keys: { ...keys, kind: 'aws-kms' } };
    await expect(
      tokenise(onKms, 'SVC-01', {
        subject,
        tokenClass: 'email',
        value: Personal.of('mix@example.test'),
        authority: authority({ context: testContext({ isSynthetic: false }) }),
      }),
    ).rejects.toMatchObject({ code: 'PRIVACY.SYNTHETIC_MISMATCH' });
  });

  it('fails closed when the key store is down', async () => {
    const down: VaultDeps = {
      ...deps,
      keys: { ...keys, generateDataKey: () => Promise.reject(new Error('kms down')) },
    };
    const subject = buyer();
    await expect(
      tokenise(down, 'SVC-01', {
        subject,
        tokenClass: 'ip_address',
        value: Personal.of('203.0.113.5'),
        authority: authority(),
      }),
    ).rejects.toThrow('kms down');
    expect(
      await count(`app.token_mapping WHERE principal_id = $1`, [await principalOf(subject)]),
    ).toBe(0);
  });

  it('cannot run inside another transaction, whose locks it would hold', async () => {
    await expect(
      transaction(pool, { isolation: 'READ COMMITTED' }, () =>
        store(buyer(), 'email', 'nested@example.test'),
      ),
    ).rejects.toThrow('DB.NESTED_TRANSACTION');
  });
});

describe('the search code (decision 0022)', () => {
  it('is the one stored, and stores nothing', async () => {
    const vault = vaultContract(deps);
    const { bidx } = await store(buyer(), 'email', 'lookup@example.test');
    const before = await count(`app.token_mapping`);
    expect(await vault.blindIndex('SVC-01', 'email', Personal.of(' LOOKUP@example.test'))).toEqual(
      bidx,
    );
    expect(await count(`app.token_mapping`)).toBe(before);
  });

  it.each(['SVC-15', 'ENG-06'])('is refused to %s', async (service) => {
    await expect(
      vaultContract(deps).blindIndex(service, 'phone', Personal.of('9876543210')),
    ).rejects.toMatchObject({ code: 'PRIVACY.NO_GRANT' });
  });

  it('lets Artisan look up phones without storing them or looking up email', async () => {
    const vault = vaultContract(deps);
    const phone = Personal.of('9876543210');
    const before = await count('app.token_mapping');
    expect(await vault.blindIndex('SVC-02', 'phone', phone)).toEqual(
      await vault.blindIndex('SVC-01', 'phone', phone),
    );
    expect(await count('app.token_mapping')).toBe(before);
    await expect(
      vault.blindIndex('SVC-02', 'email', Personal.of('lookup@example.test')),
    ).rejects.toMatchObject({ code: 'PRIVACY.NO_GRANT' });
  });

  // Being allowed to issue a class is not being allowed to look it up (decisions 0022, 0028).
  it('is refused to a service that may issue the class but was not given the lookup', async () => {
    const granted = [
      ['SVC-03', 'phone'],
      ['SVC-03', 'email'],
      ['SVC-02', 'email'],
    ] as const;
    for (const [service, tokenClass] of granted) {
      await sql(`INSERT INTO app.service_token_grant VALUES ($1, $2, 'identity', true, false)`, [
        service,
        tokenClass,
      ]);
    }
    try {
      for (const [service, tokenClass] of granted) {
        const value = tokenClass === 'phone' ? '9876543210' : 'lookup@example.test';
        await expect(
          vaultContract(deps).blindIndex(service, tokenClass, Personal.of(value)),
        ).rejects.toMatchObject({ code: 'PRIVACY.NO_GRANT' });
      }
    } finally {
      for (const [service, tokenClass] of granted) {
        await sql(
          `DELETE FROM app.service_token_grant WHERE service_id = $1 AND token_class = $2`,
          [service, tokenClass],
        );
      }
    }
  });

  it('is refused for any other class', async () => {
    await expect(
      vaultContract(deps).blindIndex('SVC-01', 'full_name' as 'email', Personal.of('X')),
    ).rejects.toMatchObject({ code: 'PRIVACY.NO_GRANT' });
  });
});

describe('reading a value', () => {
  const readIt = (token: string, over: Partial<Caller> = {}, service = 'SVC-17') =>
    vaultContract(deps).detokenise(service, {
      token,
      purpose: 'answer a support ticket',
      caller: caller(over),
    });
  const logOf = async (token: string) =>
    sql(
      `SELECT outcome, denial_reason_code, actor, elevation, step_up_at IS NOT NULL AS stepped,
              calling_service, purpose_stated, batch_size, is_synthetic
         FROM app.detokenisation_log WHERE token = $1 ORDER BY recorded_at`,
      [token],
    );

  it('returns it to a person who may, and logs the read', async () => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic Reader', 'SVC-17');
    const who = caller();
    const result = await readIt(token, who);
    expect(result.kind === 'value' && result.value.reveal()).toBe('Synthetic Reader');
    expect(await logOf(token)).toEqual([
      {
        outcome: 'value',
        denial_reason_code: null,
        actor: who.actor,
        elevation: 'step_up',
        stepped: true,
        calling_service: 'SVC-17',
        purpose_stated: 'answer a support ticket',
        batch_size: 1,
        is_synthetic: true,
      },
    ]);
  });

  it.each<[string, Decision, string]>([
    [
      'without the permission',
      { kind: 'deny', reason: 'ACCESS.NOT_HELD' },
      'PRIVACY.NO_PERMISSION',
    ],
    ['without step-up', { kind: 'step_up_required', factor: 'totp' }, 'PRIVACY.NO_STEP_UP'],
  ])('refuses %s, and logs the refusal', async (_name, decision, reason) => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-17');
    decide = () => decision;
    expect(await readIt(token)).toEqual({ kind: 'not_permitted', reason });
    expect(await logOf(token)).toMatchObject([
      { outcome: 'not_permitted', denial_reason_code: reason, elevation: 'none' },
    ]);
  });

  it('does not trust an unelevated permit, or one for another person', async () => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-17');
    decide = (permission, who) => ({
      kind: 'permit',
      authority: authority({
        permissionUsed: permission,
        context: testContext({ actor: who.actor }),
      }),
    });
    expect(await readIt(token)).toEqual({ kind: 'not_permitted', reason: 'PRIVACY.NO_STEP_UP' });
    decide = (permission) => permitted(permission, caller());
    expect(await readIt(token)).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NO_PERMISSION',
    });
  });

  it('refuses a service with no grant before anyone is asked', async () => {
    const { token } = await store(buyer(), 'email', 'nogrant@example.test', 'SVC-01');
    decide = () => {
      throw new Error('asked');
    };
    for (const service of ['SVC-02', 'SVC-17', 'SVC-03']) {
      expect(await readIt(token, {}, service)).toEqual({
        kind: 'not_permitted',
        reason: 'PRIVACY.NO_GRANT',
      });
    }
    expect(await logOf(token)).toHaveLength(3);
  });

  it('a grant on one clock does not read the same class on another', async () => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-10');
    expect(await readIt(token)).toEqual({ kind: 'not_permitted', reason: 'PRIVACY.NO_GRANT' });
  });

  it('logs an unknown token, and keeps no value passed by mistake', async () => {
    const unknown = mint('tok').displayId;
    expect(await readIt(unknown)).toMatchObject({ reason: 'PRIVACY.UNKNOWN_TOKEN' });
    expect(await logOf(unknown)).toHaveLength(1);
    expect(await readIt('oops@example.test')).toMatchObject({ reason: 'PRIVACY.UNKNOWN_TOKEN' });
    expect(await logOf('oops@example.test')).toEqual([]);
    expect(await logOf('malformed')).toHaveLength(1);
  });

  it.each(['', '  ', 'x'.repeat(121), 'call them on 98765 43210'])(
    'needs a reason that says nothing personal (%j)',
    async (purpose) => {
      const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-17');
      await expect(
        vaultContract(deps).detokenise('SVC-17', { token, purpose, caller: caller() }),
      ).rejects.toMatchObject({ code: 'PRIVACY.BAD_PURPOSE' });
    },
  );

  it('gives no value when the log cannot be written', async () => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-17');
    await sql(`REVOKE INSERT ON app.detokenisation_log FROM kalakar_vault_app`);
    try {
      await expect(readIt(token)).rejects.toThrow('permission denied');
    } finally {
      await sql(`GRANT INSERT ON app.detokenisation_log TO kalakar_vault_app`);
    }
    expect(await readIt(token)).toMatchObject({ kind: 'value' });
  });

  it('gives no value when SVC-01 cannot answer', async () => {
    const { token } = await store(buyer(), 'full_name', 'Synthetic', 'SVC-17');
    decide = () => {
      throw new Error('identity is down');
    };
    await expect(readIt(token)).rejects.toThrow('identity is down');
  });

  it('cannot be fooled by a ciphertext moved to another token', async () => {
    const a = await store(buyer(), 'full_name', 'Synthetic A', 'SVC-17');
    const b = await store(buyer(), 'full_name', 'Synthetic B', 'SVC-17');
    const [row] = await sql(`SELECT * FROM app.token_mapping WHERE token = $1`, [a.token]);
    await sql(
      `INSERT INTO app.token_mapping (token, mapping_version, principal_id, token_class,
         retention_class, dek_id, ciphertext, nonce, auth_tag, issued_by_service,
         supersedes_reason_code, is_synthetic, created_at)
       SELECT $1, 2, principal_id, token_class, retention_class, dek_id, $2, $3, $4, 'SVC-17',
              'PRIVACY.PLANTED', true, now()
         FROM app.token_mapping WHERE token = $1`,
      [b.token, row?.['ciphertext'], row?.['nonce'], row?.['auth_tag']],
    );
    await expect(readIt(b.token)).rejects.toThrow();
    expect(await logOf(b.token)).toEqual([]);
  });
});

describe("a buyer's read of their own value (decision 0101)", () => {
  const SIGNED_IN = new Date('2026-12-17T04:00:00Z');
  const asked: string[] = [];
  /** SVC-01 as for a buyer: their own permission, no step-up, the instant they signed in. */
  const selfPermit = (permission: Authority['permissionUsed'], who: Caller): Decision => {
    asked.push(permission);
    return {
      kind: 'permit',
      authority: authority({
        context: testContext({ actor: who.actor, correlationId: who.correlationId }),
        permissionUsed: permission,
        signedInAt: SIGNED_IN,
      }),
    };
  };
  const asThemselves = (subject: Subject, over: Partial<Caller> = {}) =>
    caller({ actor: toDisplayId('user', subject.ref as Id<'user'>), ...over });
  const readOwn = (token: string, who: Caller, service = 'SVC-09') =>
    vaultContract(deps).readOwn(service, {
      token,
      purpose: "the buyer's saved addresses",
      caller: who,
    });
  const logOf = async (token: string) =>
    sql(
      `SELECT outcome, denial_reason_code, actor, on_behalf_of, permission_used, elevation,
              step_up_at, calling_service, self_subject_ref
         FROM app.detokenisation_log WHERE token = $1 ORDER BY recorded_at`,
      [token],
    );

  beforeEach(() => {
    decide = selfPermit;
    asked.length = 0;
  });

  it('gives the buyer their own address, logged as their own read with when they signed in', async () => {
    const subject = buyer();
    const { token } = await store(
      subject,
      'postal_address',
      '{"line1":"Synthetic Lane"}',
      'SVC-09',
    );
    const who = asThemselves(subject);
    const result = await readOwn(token, who);
    expect(result.kind === 'value' && result.value.reveal()).toBe('{"line1":"Synthetic Lane"}');
    expect(asked).toEqual(['account.self.manage']);
    expect(await logOf(token)).toEqual([
      {
        outcome: 'value',
        denial_reason_code: null,
        actor: who.actor,
        on_behalf_of: null,
        permission_used: 'account.self.manage',
        elevation: 'subject_self',
        step_up_at: SIGNED_IN,
        calling_service: 'SVC-09',
        self_subject_ref: subject.ref,
      },
    ]);
  });

  it("refuses another buyer's value before SVC-01 is asked, and logs the refusal", async () => {
    const owner = buyer();
    const { token } = await store(owner, 'postal_address', '{"line1":"Not Yours"}', 'SVC-09');
    const someoneElse = asThemselves(buyer());
    expect(await readOwn(token, someoneElse)).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NOT_SUBJECT',
    });
    expect(asked).toEqual([]);
    expect(await logOf(token)).toMatchObject([
      {
        outcome: 'not_permitted',
        denial_reason_code: 'PRIVACY.NOT_SUBJECT',
        actor: someoneElse.actor,
        permission_used: 'account.self.manage',
        elevation: 'none',
        step_up_at: null,
        self_subject_ref: null,
      },
    ]);
  });

  it('refuses a read for the buyer by someone acting for them, and a caller who is not a user', async () => {
    const subject = buyer();
    const { token } = await store(subject, 'postal_address', '{"line1":"Synthetic"}', 'SVC-09');
    const forThem = asThemselves(subject, { onBehalfOf: mint('user').displayId });
    expect(await readOwn(token, forThem)).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NOT_SUBJECT',
    });
    expect(await readOwn(token, caller({ actor: 'system:order.checkout' }))).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NOT_SUBJECT',
    });
    expect(asked).toEqual([]);
  });

  it("is a buyer's read alone: an artisan's own value is refused", async () => {
    const maker = artisan();
    const { token } = await store(maker, 'full_name', 'Synthetic Maker', 'SVC-02');
    expect(await readOwn(token, asThemselves(maker), 'SVC-02')).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NOT_SUBJECT',
    });
  });

  it.each<[string, (permission: Authority['permissionUsed'], who: Caller) => Decision]>([
    [
      'SVC-01 refuses (the session is over)',
      () => ({ kind: 'deny', reason: 'ACCESS.SESSION_OVER' }),
    ],
    [
      'the permit gives no sign-in',
      (permission, who) => ({
        kind: 'permit',
        authority: authority({
          context: testContext({ actor: who.actor }),
          permissionUsed: permission,
        }),
      }),
    ],
    ['the permit is for another person', (permission) => selfPermit(permission, caller())],
    [
      'the permit is for another permission',
      (_permission, who) => selfPermit('privacy.token.detokenize', who),
    ],
  ])('refuses when %s', async (_name, decision) => {
    const subject = buyer();
    const { token } = await store(subject, 'postal_address', '{"line1":"Synthetic"}', 'SVC-09');
    decide = decision;
    expect(await readOwn(token, asThemselves(subject))).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NO_PERMISSION',
    });
    expect(await logOf(token)).toMatchObject([
      { outcome: 'not_permitted', denial_reason_code: 'PRIVACY.NO_PERMISSION', elevation: 'none' },
    ]);
  });

  it('still needs the service to hold its grant for the class', async () => {
    const subject = buyer();
    const { token } = await store(subject, 'email', 'own@example.test', 'SVC-01');
    expect(await readOwn(token, asThemselves(subject), 'SVC-09')).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NO_GRANT',
    });
    expect(asked).toEqual([]);
    const name = await store(subject, 'full_name', 'Synthetic Buyer', 'SVC-01');
    const read = await readOwn(name.token, asThemselves(subject), 'SVC-01');
    expect(read.kind === 'value' && read.value.reveal()).toBe('Synthetic Buyer');
  });

  it.each(['', 'x'.repeat(121), 'call them on 98765 43210'])(
    'needs a reason that says nothing personal for an own read too (%j; AI11)',
    async (purpose) => {
      const subject = buyer();
      const { token } = await store(subject, 'postal_address', '{"line1":"Synthetic"}', 'SVC-09');
      await expect(
        vaultContract(deps).readOwn('SVC-09', { token, purpose, caller: asThemselves(subject) }),
      ).rejects.toMatchObject({ code: 'PRIVACY.BAD_PURPOSE' });
      expect(asked).toEqual([]);
      expect(await logOf(token)).toEqual([]);
    },
  );

  it.each(['withheld_erased', 'value'])(
    "has the database refuse a %s row of one's own read naming someone else (AI25)",
    async (outcome) => {
      const owner = buyer();
      const { token } = await store(owner, 'postal_address', '{"line1":"Synthetic"}', 'SVC-09');
      const intruder = buyer();
      await store(intruder, 'email', 'intruder@example.test', 'SVC-01');
      await expect(
        sql(
          `INSERT INTO app.detokenisation_log
             (detokenisation_id, token, principal_id, token_class, outcome, actor, permission_used,
              elevation, step_up_at, calling_service, purpose_stated, correlation_id, is_synthetic,
              self_subject_ref)
           VALUES ($1, $2, $3, 'postal_address', $4, $5, 'account.self.manage', 'subject_self',
                   now(), 'SVC-09', 'a forged own read', 'req_test', true, $6)`,
          [
            newUuidV7(),
            token,
            await principalOf(owner),
            outcome,
            toDisplayId('user', intruder.ref as Id<'user'>),
            intruder.ref,
          ],
        ),
      ).rejects.toThrow('KLK.SELF_READ_NOT_SUBJECT');
    },
  );

  it('a staff read of the same value still needs a step-up, not a sign-in', async () => {
    const subject = buyer();
    const { token } = await store(subject, 'postal_address', '{"line1":"Synthetic"}', 'SVC-12');
    decide = selfPermit;
    expect(
      await vaultContract(deps).detokenise('SVC-12', {
        token,
        purpose: 'label generation',
        caller: asThemselves(subject),
      }),
    ).toEqual({ kind: 'not_permitted', reason: 'PRIVACY.NO_STEP_UP' });
  });
});

// Synthetic closure dates exercise the India midnight boundary and leap-day clamping.
// Use today's event ID so that the processed-event partition is the current one.
function closure(subject: Subject, at: string) {
  const order = mint('order');
  const draft = OrderClosed.create({
    aggregateId: order.displayId,
    context: testContext(),
    payload: { delivered_at: new Date(Date.parse(at) - 8 * 86400000).toISOString(), closed_at: at },
  });
  const event = parseEnvelope({ ...draft, recorded_at: draft.occurred_at } satisfies Envelope);
  const deliver = (matched = true) =>
    orderClosed(deps, () => ({
      buyerFor: (ref, day, synthetic) => {
        expect([ref, day, synthetic]).toEqual([order.displayId, new Date(at), true]);
        return Promise.resolve(matched ? toDisplayId('user', subject.ref as Id<'user'>) : null);
      },
    })).handle(event);
  return { deliver, id: order.id };
}

describe('OrderClosed and operational retention (0110)', () => {
  it('uses the seeded India calendar floor, retries unmatched closures and never shortens a binding', async () => {
    const subject = buyer();
    const first = closure(subject, '2028-02-28T18:30:00.000Z');
    await expect(first.deliver(false)).rejects.toMatchObject({ code: 'PRIVACY.WRONG_STATE' });
    await expect(first.deliver()).rejects.toMatchObject({ code: 'PRIVACY.UNKNOWN_PERSON' });
    await store(subject, 'postal_address', 'Synthetic lane', 'SVC-09');
    const principal = await principalOf(subject);
    const binding = () =>
      sql(
        `SELECT retention_class, state, origin, origin_ref,shred_not_before::text AS until_day
    FROM app.retention_binding WHERE principal_id=$1`,
        [principal],
      );
    await sql('UPDATE app.principal SET is_synthetic=false WHERE principal_id=$1', [principal]);
    await expect(first.deliver()).rejects.toMatchObject({ code: 'PRIVACY.SYNTHETIC_MISMATCH' });
    await sql('UPDATE app.principal SET is_synthetic=true WHERE principal_id=$1', [principal]);
    expect(await first.deliver()).toBe('handled');
    expect(await first.deliver()).toBe('duplicate');
    const expected = {
      retention_class: 'operational',
      state: 'running',
      origin: 'order_closure',
      origin_ref: first.id,
      until_day: '2031-02-28',
    };
    expect(await binding()).toEqual([expected]);
    await sql("UPDATE app.retention_binding SET state='due' WHERE principal_id=$1", [principal]);
    const later = closure(subject, '2028-03-31T18:30:00.000Z');
    expect(await later.deliver()).toBe('handled');
    await closure(subject, '2028-02-01T06:00:00.000Z').deliver();
    expect(await binding()).toEqual([
      { ...expected, origin_ref: later.id, until_day: '2031-04-01' },
    ]);
  });
});

describe('a person announced by SVC-01', () => {
  const announce = (subject: Subject, kind = subject.type as string): EnvelopeDraft =>
    UserRegistered.create({
      aggregateId: mint('user').displayId,
      context: testContext(),
      payload: {
        user_id: subject.ref,
        user_kind: kind as 'buyer',
        email_token: null,
        phone_token: null,
        full_name_token: null,
      },
    });
  const deliver = (draft: EnvelopeDraft) =>
    userRegistered(deps).handle(
      parseEnvelope({ ...draft, recorded_at: draft.occurred_at } satisfies Envelope),
    );

  it('gets a principal once, however often it is delivered', async () => {
    const subject: Subject = { type: 'staff', ref: newId('user') };
    const draft = announce(subject);
    expect(await deliver(draft)).toBe('handled');
    expect(await deliver(draft)).toBe('duplicate');
    expect(await count(`app.principal WHERE subject_ref = $1`, [subject.ref])).toBe(1);
    const principal = await principalOf(subject);
    const [event] = (await envelopes('AuditRecorded')).filter(
      (e) => e.causation_id !== null && e.payload['action'] === 'registered',
    );
    expect(event).toMatchObject({
      actor: 'system:privacy.principal_registrar',
      payload: { permission_used: 'privacy.principal.register', session_id: null },
    });
    expect(principal).not.toBe('undefined');
  });

  it('keeps the principal a value already made', async () => {
    const subject = buyer();
    await store(subject, 'email', 'first@example.test');
    const before = await principalOf(subject);
    expect(await deliver(announce(subject))).toBe('handled');
    expect(await principalOf(subject)).toBe(before);
  });

  it('is ignored when it is a machine', async () => {
    const ref = newId('user');
    expect(await deliver(announce({ type: 'staff', ref }, 'system'))).toBe('handled');
    expect(await count(`app.principal WHERE subject_ref = $1`, [ref])).toBe(0);
  });
});

describe('the pseudonym', () => {
  it('is the same each time, differs per purpose and person, and gets one key', async () => {
    const subject = buyer();
    await store(subject, 'email', 'pid@example.test');
    const one = await mintPid(deps, subject, 'marketing');
    expect(one).toHaveLength(16);
    expect(await mintPid(deps, subject, 'marketing')).toEqual(one);
    expect(await mintPid(deps, subject, 'transactional')).not.toEqual(one);
    const other = buyer();
    await store(other, 'email', 'pid2@example.test');
    expect(await mintPid(deps, other, 'marketing')).not.toEqual(one);
    expect(
      await count(
        `app.principal_dek WHERE principal_id = $1 AND retention_class = 'pseudonymous'`,
        [await principalOf(subject)],
      ),
    ).toBe(1);
    await expect(mintPid(deps, buyer(), 'marketing')).rejects.toMatchObject({
      code: 'PRIVACY.UNKNOWN_PERSON',
    });
  });
});

describe('consent', () => {
  // Labelled synthetic words: the real ones are the lawyer's (plan §B14).
  const words = (n: number, locale: string) => `SYNTHETIC NOTICE ${n.toString()} ${locale}`;
  let version = 0;
  const desk = () => privacyDesk(deps);
  async function publish(purpose: string, effectiveFrom: Date): Promise<number> {
    version += 1;
    for (const locale of ['en-IN', 'hi-IN'] as const) {
      await desk().draftNotice(caller(), {
        purpose,
        version,
        locale,
        text: words(version, locale),
      });
    }
    await desk().publishNotice(caller(), { purpose, version, effectiveFrom });
    return version;
  }
  const consent = (subject: Subject, decision: 'granted' | 'withdrawn', over: object = {}) =>
    desk().recordArtisanConsent(caller(), {
      subject,
      purpose: 'likeness',
      decision,
      locale: 'hi-IN',
      channel: 'admin_console',
      ...over,
    });

  it('cannot be asked before its notice is published in both languages', async () => {
    await expect(consent(artisan(), 'granted')).rejects.toMatchObject({
      code: 'PRIVACY.NOTICE_NOT_PUBLISHED',
    });
    await desk().draftNotice(caller(), {
      purpose: 'press',
      version: 900,
      locale: 'en-IN',
      text: words(900, 'en-IN'),
    });
    await expect(
      desk().publishNotice(caller(), {
        purpose: 'press',
        version: 900,
        effectiveFrom: new Date(),
      }),
    ).rejects.toMatchObject({ code: 'PRIVACY.NOTICE_NOT_PUBLISHED' });
  });

  it('is not asked in one language only, even if one was published alone', async () => {
    await sql(
      `INSERT INTO app.consent_notice (notice_id, purpose_code, notice_version, locale, notice_text,
         notice_hash, status, effective_from)
       VALUES ($1, 'social_media', 901, 'hi-IN', 'SYNTHETIC', $2, 'published', '2026-11-01')`,
      [newUuidV7(), noticeHash('SYNTHETIC')],
    );
    await expect(consent(artisan(), 'granted', { purpose: 'social_media' })).rejects.toMatchObject({
      code: 'PRIVACY.NOTICE_NOT_PUBLISHED',
    });
  });

  it('is recorded against the words shown, chained, published and audited', async () => {
    const first = await publish('likeness', new Date('2026-11-01T00:00:00Z'));
    const subject = artisan();
    expect(await vaultContract(deps).consentState(subject, 'likeness')).toBeNull();
    const given = await consent(subject, 'granted');
    expect(given).toEqual({ decision: 'granted', noticeVersion: first, consentSeq: 1 });
    const withdrawn = await consent(subject, 'withdrawn', {
      channel: 'field_paper',
      evidenceRef: 'scan-0001',
    });
    expect(withdrawn).toEqual({ decision: 'withdrawn', noticeVersion: first, consentSeq: 2 });
    expect(await vaultContract(deps).consentState(subject, 'likeness')).toMatchObject(withdrawn);

    const principalId = await principalOf(subject);
    expect(await brokenLinks(deps, principalId)).toEqual([]);
    const [recorded] = (await envelopes('ConsentRecorded')).filter(
      (e) => e.payload['principal_id'] === principalId,
    );
    expect(recorded?.payload).toEqual({
      principal_id: principalId,
      subject_type: 'artisan',
      subject_ref: subject.ref,
      purpose_code: 'likeness',
      notice_version: first,
      channel: 'admin_console',
      consent_seq: 1,
    });
    expect(
      (await envelopes('ConsentWithdrawn')).filter(
        (e) => e.payload['principal_id'] === principalId,
      ),
    ).toHaveLength(1);
    expect(await audits(recorded?.aggregate_id ?? '')).toEqual([
      'principal.registered',
      'principal.consent_granted',
      'principal.consent_withdrawn',
    ]);
  });

  it('a new version of the words closes the old one at one instant', async () => {
    const from = new Date('2026-11-20T00:00:00Z');
    const next = await publish('likeness', from);
    const subject = artisan();
    // Paper signed before the change, entered after it, is held to the words of its day.
    const before = await consent(subject, 'granted', {
      channel: 'field_paper',
      evidenceRef: 'scan-0002',
      occurredAt: new Date('2026-11-10T00:00:00Z'),
    });
    expect(before.noticeVersion).toBe(next - 1);
    const renewed = await consent(subject, 'granted');
    expect(renewed).toMatchObject({ noticeVersion: next, consentSeq: 2 });
    await expect(consent(subject, 'granted')).rejects.toMatchObject({
      code: 'PRIVACY.ALREADY_GRANTED',
    });
  });

  it('keeps one chain when two decisions arrive at once', async () => {
    await publish('platform_display', new Date('2026-11-01T00:00:00Z'));
    await publish('press', new Date('2026-11-01T00:00:00Z'));
    const subject = artisan();
    await Promise.all(
      ['likeness', 'platform_display', 'press'].map((purpose) =>
        consent(subject, 'granted', { purpose }),
      ),
    );
    const principalId = await principalOf(subject);
    expect(await brokenLinks(deps, principalId)).toEqual([]);
    expect(await count(`app.consent_record WHERE principal_id = $1`, [principalId])).toBe(3);
  });

  it('finds words changed in place, and a changed record', async () => {
    const subject = artisan();
    await consent(subject, 'granted');
    const principalId = await principalOf(subject);
    const [notice] = await sql(
      `SELECT n.notice_id, n.notice_text FROM app.consent_record r
         JOIN app.consent_notice n USING (notice_id) WHERE r.principal_id = $1`,
      [principalId],
    );
    await sql(`UPDATE app.consent_notice SET notice_text = 'CHANGED' WHERE notice_id = $1`, [
      notice?.['notice_id'],
    ]);
    expect(await brokenLinks(deps, principalId)).toEqual([1]);
    await sql(`UPDATE app.consent_notice SET notice_text = $2 WHERE notice_id = $1`, [
      notice?.['notice_id'],
      notice?.['notice_text'],
    ]);
    expect(await brokenLinks(deps, principalId)).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    [
      'a buyer’s decision on an artisan’s purpose',
      () => consent(buyer(), 'granted'),
      'PRIVACY.NOT_OWN',
    ],
    [
      'an artisan on a buyer’s purpose',
      () => consent(artisan(), 'granted', { purpose: 'marketing' }),
      'PRIVACY.WRONG_PERSON_FOR_PURPOSE',
    ],
    [
      'an unknown purpose',
      () => consent(artisan(), 'granted', { purpose: 'anything' }),
      'PRIVACY.UNKNOWN_PURPOSE',
    ],
    [
      'paper without its scan',
      () => consent(artisan(), 'granted', { channel: 'field_paper' }),
      'PRIVACY.EVIDENCE_REQUIRED',
    ],
    [
      'a withdrawal of nothing',
      () => consent(artisan(), 'withdrawn'),
      'PRIVACY.NOTHING_TO_WITHDRAW',
    ],
    [
      'a decision from the future',
      () => consent(artisan(), 'granted', { occurredAt: new Date(Date.now() + 60_000) }),
      'PRIVACY.BAD_VALUE',
    ],
  ])('refuses %s', async (_name, act, code) => {
    await expect(act()).rejects.toMatchObject({ code });
  });

  describe('of a buyer', () => {
    const own = (
      who: Caller,
      subject: Subject,
      purpose: string,
      decision: 'granted' | 'withdrawn',
    ) =>
      desk().recordOwnConsent(who, {
        subject,
        purpose,
        decision,
        locale: 'en-IN',
        channel: 'web',
      });

    it('is theirs alone to give, and withdrawal makes the marketing key due', async () => {
      await publish('marketing', new Date('2026-11-01T00:00:00Z'));
      const me = mint('user');
      const who = caller({ actor: me.displayId });
      const subject: Subject = { type: 'buyer', ref: me.id };
      await expect(own(caller(), subject, 'marketing', 'granted')).rejects.toMatchObject({
        code: 'PRIVACY.NOT_OWN',
      });
      await expect(
        own(who, { type: 'artisan', ref: me.id }, 'likeness', 'granted'),
      ).rejects.toMatchObject({ code: 'PRIVACY.NOT_OWN' });
      await own(who, subject, 'marketing', 'granted');
      const principalId = await principalOf(subject);
      const [cmk] = await sql(
        `SELECT cmk_id FROM app.cmk_register WHERE retention_class = 'marketing' LIMIT 1`,
      );
      await sql(
        `INSERT INTO app.principal_dek (dek_id, principal_id, retention_class, cmk_id, wrapped_dek,
           created_at, is_synthetic) VALUES ($1, $2, 'marketing', $3, $4, now(), true)`,
        [newUuidV7(), principalId, cmk?.['cmk_id'], Buffer.alloc(60, 1)],
      );
      await own(who, subject, 'marketing', 'withdrawn');
      const [binding] = await sql(
        `SELECT origin, state FROM app.retention_binding WHERE principal_id = $1`,
        [principalId],
      );
      expect(binding).toEqual({ origin: 'consent_withdrawal', state: 'due' });
    });

    it('is never asked for what the contract needs', async () => {
      const me = mint('user');
      await expect(
        own(
          caller({ actor: me.displayId }),
          { type: 'buyer', ref: me.id },
          'transactional',
          'granted',
        ),
      ).rejects.toMatchObject({ code: 'PRIVACY.NOT_REFUSABLE' });
    });
  });

  it('hashes words the same however their characters are composed', () => {
    const cp = String.fromCodePoint;
    expect(noticeHash(cp(0x101))).toEqual(noticeHash(cp(0x61, 0x304)));
  });
});

describe('rights requests', () => {
  const desk = (over: Partial<VaultDeps> = {}) => privacyDesk({ ...deps, ...over });
  const received = new Date('2026-12-01T00:00:00Z');
  const dueAt = new Date('2027-01-01T00:00:00Z'); // synthetic: no source gives the days
  const lodge = (
    subject: Subject,
    type: 'access_export' | 'correction' | 'erasure',
    who = caller(),
  ) => desk().lodge(who, { subject, type, receivedAt: received, dueAt });
  async function person(): Promise<Subject> {
    const subject = buyer();
    const n = Math.floor(Math.random() * 1e8)
      .toString()
      .padStart(8, '0');
    await store(subject, 'email', `p${n}@example.test`);
    await store(subject, 'phone', `98${n}`);
    await store(subject, 'ip_address', '203.0.113.50');
    await store(subject, 'full_name', 'Synthetic Payer', 'SVC-10');
    return subject;
  }

  it('an export is worked by hand, completed and published', async () => {
    const subject = await person();
    const { requestRef } = await lodge(subject, 'access_export');
    expect((await desk().openRequests(caller())).map((r) => r.requestRef)).toContain(requestRef);
    const assessed = await desk().assessScope(caller(), requestRef);
    expect(assessed.state).toBe('scope_assessed');
    expect(assessed.scope.map((l) => [l.retentionClass, l.disposition, l.tokenCount])).toEqual([
      ['financial', 'not_applicable', 1],
      ['identity', 'not_applicable', 2],
      ['operational', 'not_applicable', 1],
    ]);
    await desk().complete(caller(), requestRef);
    expect((await read(deps, requestRef)).state).toBe('completed');
    const [event] = (await envelopes('ExportCompleted')).filter(
      (e) => e.payload['request_ref'] === requestRef,
    );
    expect(event?.payload).toMatchObject({
      subject_ref: subject.ref,
      artefact_expires_at: null,
    });
    expect(await audits(requestRef)).toEqual([
      'rights_request.lodged',
      'rights_request.scope_assessed',
      'rights_request.completed',
    ]);
  });

  it('a correction changes what the token reads, keeps the history, and returns the new code', async () => {
    const subject = await person();
    const { token, bidx } = await store(subject, 'email', 'wrong@example.test');
    const fix = (value: string, requestRef: string, service = 'SVC-01') =>
      correct(deps, service, {
        token,
        value: Personal.of(value),
        requestRef,
        authority: authority(),
      });
    const { requestRef } = await lodge(subject, 'correction');
    await expect(fix('right@example.test', requestRef)).rejects.toMatchObject({
      code: 'PRIVACY.WRONG_STATE',
    });
    await desk().assessScope(caller(), requestRef);
    await expect(fix('right@example.test', requestRef, 'SVC-02')).rejects.toMatchObject({
      code: 'PRIVACY.NO_GRANT',
    });
    const fixed = await fix('right@example.test', requestRef);
    expect(fixed.token).toBe(token);
    expect(fixed.bidx).not.toEqual(bidx);
    expect(await count(`app.token_mapping WHERE token = $1`, [token])).toBe(2);
    // The corrected value is the token's; the old one is nobody's any more.
    expect(await store(subject, 'email', 'right@example.test')).toEqual(fixed);
    expect((await store(subject, 'email', 'wrong@example.test')).token).not.toBe(token);
    expect(await audits(token)).toEqual(['vault_token.corrected']);
  });

  it('says who else shares a contact point: a maker who also buys', async () => {
    const maker = artisan();
    await store(maker, 'phone', '9811111111', 'SVC-02');
    const self = buyer();
    await store(self, 'phone', '98111 11111');
    const { alsoHeldAs } = await lodge(self, 'access_export');
    expect(alsoHeldAs).toEqual([maker]);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ['an unknown person', () => lodge(buyer(), 'erasure'), 'PRIVACY.UNKNOWN_PERSON'],
    [
      'a due date before receipt',
      async () =>
        desk().lodge(caller(), {
          subject: await person(),
          type: 'erasure',
          receivedAt: received,
          dueAt: received,
        }),
      'PRIVACY.BAD_VALUE',
    ],
    [
      'an unknown request',
      () => desk().complete(caller(), mint('dsar').displayId),
      'PRIVACY.UNKNOWN_REQUEST',
    ],
  ])('refuses %s', async (_name, act, code) => {
    await expect(act()).rejects.toMatchObject({ code });
  });

  describe('an erasure', () => {
    const requester = caller();
    const approver = caller();
    const suppressed: { requestRef: string; kind: 'phone' | 'email'; digest: Buffer }[] = [];
    const suppression = {
      pepperArn: 'local:pepper/suppression',
      record: (request: {
        readonly requestRef: string;
        readonly contacts: readonly { readonly kind: 'phone' | 'email'; readonly digest: Buffer }[];
      }) => {
        suppressed.push(...request.contacts.map((c) => ({ requestRef: request.requestRef, ...c })));
        return Promise.resolve();
      },
    };
    const ready = async (subject: Subject): Promise<string> => {
      const { requestRef } = await lodge(subject, 'erasure', requester);
      await desk().assessScope(requester, requestRef);
      await desk().approve(approver, requestRef);
      return requestRef;
    };

    it('refuses a stale assessment both before and after approval when another order closes', async () => {
      const a = await person();
      const { requestRef } = await lodge(a, 'erasure', requester);
      await desk().assessScope(requester, requestRef);
      await closure(a, '2028-02-18T10:00:00.000Z').deliver();
      await expect(desk().approve(approver, requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.WRONG_STATE',
      });

      const b = await person();
      await closure(b, '2028-03-18T10:00:00.000Z').deliver();
      const approved = await ready(b);
      await closure(b, '2028-04-18T10:00:00.000Z').deliver();
      await expect(desk({ suppression }).execute(approver, approved)).rejects.toMatchObject({
        code: 'PRIVACY.WRONG_STATE',
      });
      expect(suppressed.some((row) => row.requestRef === approved)).toBe(false);
      expect((await read(deps, approved)).state).toBe('awaiting_approval');
      expect(
        await count('app.erasure_tombstone WHERE principal_id=$1', [await principalOf(b)]),
      ).toBe(0);
    });

    it('checks again when an order closes while suppression is being recorded', async () => {
      const subject = await person();
      const requestRef = await ready(subject);
      let called = false;
      const recording = {
        ...suppression,
        record: async () => {
          called = true;
          await closure(subject, '2028-06-05T10:00:00.000Z').deliver();
        },
      };
      await expect(
        desk({ suppression: recording }).execute(approver, requestRef),
      ).rejects.toMatchObject({ code: 'PRIVACY.WRONG_STATE' });
      expect(called).toBe(true);
      expect((await read(deps, requestRef)).state).toBe('awaiting_approval');
      expect(
        await count('app.erasure_tombstone WHERE principal_id=$1', [await principalOf(subject)]),
      ).toBe(0);
    });

    it('defers the operational key and extends a live deferral on a late delivery of OrderClosed', async () => {
      const subject = await person();
      await closure(subject, '2028-01-05T10:00:00.000Z').deliver();
      const requestRef = await ready(subject);
      const done = await desk({ suppression }).execute(approver, requestRef);
      expect(done.scope.find((l) => l.retentionClass === 'operational')).toMatchObject({
        disposition: 'shred_deferred',
        shredNotBefore: '2031-01-05',
      });
      await closure(subject, '2028-05-05T10:00:00.000Z').deliver();
      expect(
        await sql(
          `SELECT status,shred_not_before::text AS until_day FROM app.principal_dek
        WHERE principal_id=$1 AND retention_class='operational'`,
          [await principalOf(subject)],
        ),
      ).toEqual([{ status: 'active', until_day: '2031-05-05' }]);
    });

    it('is published at once, and stops new values for the person', async () => {
      const subject = await person();
      const { requestRef } = await lodge(subject, 'erasure');
      expect((await envelopes('ErasureRequested')).map((e) => e.payload['request_ref'])).toContain(
        requestRef,
      );
      await expect(store(subject, 'email', 'late@example.test')).rejects.toMatchObject({
        code: 'PRIVACY.ERASURE_PENDING',
      });
      await expect(lodge(subject, 'erasure')).rejects.toMatchObject({
        code: 'PRIVACY.ERASURE_PENDING',
      });
      expect(await vaultContract(deps).consentState(subject, 'marketing')).toBeNull();
    });

    it('can be refused, and the person is whole again', async () => {
      const subject = await person();
      const { requestRef } = await lodge(subject, 'erasure');
      await desk().close(caller(), {
        requestRef,
        outcome: 'rejected',
        reasonCode: 'PRIVACY.NOT_VERIFIED',
      });
      await expect(store(subject, 'email', 'again@example.test')).resolves.toBeDefined();
      await expect(desk().assessScope(caller(), requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.WRONG_STATE',
      });
    });

    it('needs a second person, in the code and in the database', async () => {
      const { requestRef } = await lodge(await person(), 'erasure', requester);
      await desk().assessScope(requester, requestRef);
      await expect(desk().approve(requester, requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.SAME_PERSON',
      });
      await expect(
        sql(
          `UPDATE app.rights_request SET approved_by = requested_by, approved_at = now()
            WHERE display_id = $1`,
          [requestRef],
        ),
      ).rejects.toThrow('rights_request_approver_differs');
      await expect(desk({ suppression }).execute(approver, requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.WRONG_STATE',
      });
    });

    it('cannot be carried out until SVC-15 can be told (stage 2)', async () => {
      const requestRef = await ready(await person());
      await expect(desk().execute(approver, requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.SUPPRESSION_UNAVAILABLE',
      });
    });

    it('destroys nothing when the suppression is not recorded', async () => {
      const subject = await person();
      const requestRef = await ready(subject);
      const failing = { ...suppression, record: () => Promise.reject(new Error('svc-15 down')) };
      await expect(desk({ suppression: failing }).execute(approver, requestRef)).rejects.toThrow(
        'svc-15 down',
      );
      expect((await read(deps, requestRef)).state).toBe('awaiting_approval');
      expect(
        await count(`app.principal_dek WHERE principal_id = $1 AND status = 'destroyed'`, [
          await principalOf(subject),
        ]),
      ).toBe(0);
    });

    it("gives an erased buyer's own read nothing, as a fact, and opens no key (AI09)", async () => {
      const subject = await person();
      const { token } = await store(
        subject,
        'postal_address',
        '{"line1":"Synthetic Gone"}',
        'SVC-09',
      );
      const requestRef = await ready(subject);
      await desk({ suppression }).execute(approver, requestRef);
      const own = caller({ actor: toDisplayId('user', subject.ref as Id<'user'>) });
      const permits: string[] = [];
      decide = (permission, who) => {
        permits.push(permission);
        return {
          kind: 'permit',
          authority: authority({
            context: testContext({ actor: who.actor, correlationId: who.correlationId }),
            permissionUsed: permission,
            signedInAt: new Date(),
          }),
        };
      };
      const result = await vaultContract(deps).readOwn('SVC-09', {
        token,
        purpose: "the buyer's saved addresses",
        caller: own,
      });
      expect(result).toEqual({ kind: 'withheld_erased' });
      expect(permits).toEqual([]);
      expect(
        await sql(`SELECT outcome FROM app.detokenisation_log WHERE token = $1`, [token]),
      ).toEqual([{ outcome: 'withheld_erased' }]);
    });

    it('destroys the keys that may go, keeps what the law holds, and says which', async () => {
      const subject = await person();
      const { token: name } = await store(subject, 'full_name', 'Synthetic Erased', 'SVC-17');
      const principalId = await principalOf(subject);
      const requestRef = await ready(subject);
      suppressed.length = 0;
      const done = await desk({ suppression }).execute(approver, requestRef);

      expect(done.state).toBe('completed');
      expect(done.scope.map((l) => [l.retentionClass, l.disposition, l.tokenCount])).toEqual([
        ['financial', 'shred_deferred', 1],
        ['identity', 'shred_now', 2],
        ['operational', 'shred_now', 2],
      ]);
      const financial = done.scope[0];
      expect(financial?.basis).toBe('Blueprint §17 seven-year floor');
      expect(financial?.shredNotBefore).toMatch(/^203[0-9]-/);
      // The phone and the email, each named for what it is, under this request (DM-16 §06).
      expect(suppressed.map((s) => [s.requestRef, s.kind]).sort()).toEqual([
        [requestRef, 'email'],
        [requestRef, 'phone'],
      ]);
      expect(suppressed.every((s) => s.digest.length === 32)).toBe(true);

      const keysLeft = await sql(
        `SELECT retention_class, status, wrapped_dek IS NULL AS gone FROM app.principal_dek
          WHERE principal_id = $1 ORDER BY 1`,
        [principalId],
      );
      expect(keysLeft).toEqual([
        { retention_class: 'financial', status: 'active', gone: false },
        { retention_class: 'identity', status: 'destroyed', gone: true },
        { retention_class: 'operational', status: 'destroyed', gone: true },
      ]);
      const stones = await sql(
        `SELECT retention_class, tokens_shredded, requested_by, approved_by
           FROM app.erasure_tombstone WHERE principal_id = $1 ORDER BY 1`,
        [principalId],
      );
      expect(stones).toMatchObject([
        { retention_class: 'identity', requested_by: requester.actor, approved_by: approver.actor },
        { retention_class: 'operational' },
      ]);

      const [event] = (await envelopes('ErasureCompleted')).filter(
        (e) => e.payload['request_ref'] === requestRef,
      );
      expect(event?.payload['retention_classes']).toEqual(['identity', 'operational']);
      expect(event?.payload['tokens']).toHaveLength(4);
      expect(event?.payload['carve_outs']).toEqual([
        { retention_class: 'financial', shred_not_before: financial?.shredNotBefore },
      ]);
      expect(Object.keys(event?.payload ?? {}).some((k) => k.includes('bidx'))).toBe(false);

      // The value is gone for everyone; the refusal is a fact, not an error.
      const result = await vaultContract(deps).detokenise('SVC-17', {
        token: name,
        purpose: 'answer a support ticket',
        caller: caller(),
      });
      expect(result).toEqual({ kind: 'withheld_erased' });
      await expect(store(subject, 'email', 'back@example.test')).rejects.toMatchObject({
        code: 'PRIVACY.ERASED',
      });
      expect(await mintPid(deps, subject, 'marketing').catch((e: unknown) => e)).toMatchObject({
        code: 'PRIVACY.ERASED',
      });
    });

    it('goes on from where it stopped', async () => {
      const subject = await person();
      const requestRef = await ready(subject);
      await sql(
        `UPDATE app.rights_request SET state = 'executing', suppression_recorded_at = now()
          WHERE display_id = $1`,
        [requestRef],
      );
      suppressed.length = 0;
      expect((await desk({ suppression }).execute(approver, requestRef)).state).toBe('completed');
      expect(suppressed).toEqual([]);
      await expect(desk({ suppression }).execute(approver, requestRef)).rejects.toMatchObject({
        code: 'PRIVACY.WRONG_STATE',
      });
    });

    it('keeps one chain of tombstones when several run at once', async () => {
      const refs = await Promise.all(
        (await Promise.all([person(), person(), person()])).map(ready),
      );
      await Promise.all(refs.map((ref) => desk({ suppression }).execute(approver, ref)));
      const stones = await sql(
        `SELECT tombstone_seq, prev_row_hash, row_hash FROM app.erasure_tombstone
          ORDER BY tombstone_seq`,
      );
      stones.forEach((stone, i) => {
        expect(Number(stone['tombstone_seq'])).toBe(i + 1);
        expect(stone['prev_row_hash']).toEqual(i === 0 ? null : stones[i - 1]?.['row_hash']);
      });
    });
  });

  describe("a person's handle, for SVC-15 (decision 0084)", () => {
    const handleOf: VaultContract['principalOf'] = (types, ref) =>
      vaultContract(deps).principalOf(types, ref);

    it('is the principal, in the role asked about, and nothing else', async () => {
      const subject = await person();
      expect(await handleOf(['staff', 'buyer'], subject.ref)).toEqual({
        principalId: await principalOf(subject),
        type: 'buyer',
      });
      expect(await handleOf(['staff', 'artisan'], subject.ref)).toBeNull();
      expect(await handleOf([], subject.ref)).toBeNull();
      expect(await handleOf(['buyer'], buyer().ref)).toBeNull();
    });

    it('is no one once an erasure has begun', async () => {
      const subject = await person();
      await lodge(subject, 'erasure');
      expect(await handleOf(['buyer'], subject.ref)).toBeNull();
    });

    it('chooses no one when the same ID is a person in two of the roles asked about', async () => {
      const subject = await person();
      const twin: Subject = { type: 'staff', ref: subject.ref };
      await store(twin, 'email', 'twin@example.test');
      expect(await handleOf(['buyer', 'staff'], subject.ref)).toBeNull();
      expect((await handleOf(['staff'], subject.ref))?.type).toBe('staff');
    });
  });
});

describe('starting', () => {
  const start = (over: Record<string, string> = {}) =>
    PRIVACY_VAULT.start({
      env: { ...env, ...over },
      contracts: { resolve: () => access as never },
      provide: () => undefined,
    });

  it('gives the host its outbox, its consumer and its health', async () => {
    const running = await start();
    expect(running.outboxes?.map((o) => o.service)).toEqual(['privacy-vault']);
    expect(running.consumers?.map((c) => [c.group, c.eventTypes])).toEqual([
      ['privacy.principal_registrar', ['UserRegistered']],
      ['privacy.order_closure', ['OrderClosed']],
    ]);
    await expect(running.health?.[0]?.check()).resolves.toBeUndefined();
    await running.stop?.();
  });

  it('refuses the development keys in production', async () => {
    await expect(start({ KALAKAR_ENV: 'production' })).rejects.toThrow('KEYS.LOCAL_IN_PRODUCTION');
  });

  it('refuses keys of another kind than the registers name', async () => {
    await expect(checkRegisters(pool, awsKeys({} as never))).rejects.toMatchObject({
      code: 'PRIVACY.KEYS_OF_ANOTHER_KIND',
    });
  });

  it('refuses the development keys over a real person', async () => {
    const id: Uuid = newUuidV7();
    await sql(
      `INSERT INTO app.principal (principal_id, subject_type, subject_ref, first_seen_at)
       VALUES ($1, 'buyer', $1, now())`,
      [id],
    );
    await expect(start()).rejects.toMatchObject({ code: 'PRIVACY.REAL_DATA_ON_LOCAL_KEYS' });
    await sql(`DELETE FROM app.principal WHERE principal_id = $1`, [id]);
  });

  it('refuses a normaliser that is not the one registered', async () => {
    await sql(
      `UPDATE app.normaliser_register SET fixture_hash = sha256('other')
        WHERE normaliser_name = 'email_lower'`,
    );
    await expect(start()).rejects.toMatchObject({ code: 'PRIVACY.SEED_DIFFERS' });
  });

  it('widens the grants a decision widened, and no other (decisions 0032, 0042, 0101)', async () => {
    await sql(`UPDATE app.service_token_grant SET may_detokenise = false
                WHERE service_id IN ('SVC-01', 'SVC-02', 'SVC-09')
                  AND token_class <> 'message_body'`);
    await PRIVACY_VAULT.seed?.({ env, auditActions: [] });
    expect(
      await sql(`SELECT service_id, token_class FROM app.service_token_grant
                  WHERE service_id IN ('SVC-01', 'SVC-02', 'SVC-09') AND may_detokenise
                  ORDER BY 1, 2`),
    ).toEqual([
      { service_id: 'SVC-01', token_class: 'email' },
      { service_id: 'SVC-01', token_class: 'full_name' },
      { service_id: 'SVC-02', token_class: 'full_name' },
      { service_id: 'SVC-02', token_class: 'phone' },
      { service_id: 'SVC-09', token_class: 'message_body' },
      { service_id: 'SVC-09', token_class: 'postal_address' },
    ]);
  });

  it('refuses a changed note grant instead of widening it on reseed (0109)', async () => {
    const grant = "WHERE service_id='SVC-09' AND token_class='message_body'";
    await sql('UPDATE app.service_token_grant SET may_detokenise=false ' + grant);
    try {
      await expect(PRIVACY_VAULT.seed?.({ env, auditActions: [] })).rejects.toMatchObject({
        code: 'PRIVACY.SEED_DIFFERS',
      });
    } finally {
      await sql('UPDATE app.service_token_grant SET may_detokenise=true ' + grant);
    }
  });

  it('refuses a missing or a changed grant', async () => {
    await sql(`UPDATE app.service_token_grant SET may_detokenise = true
                WHERE service_id = 'SVC-01' AND token_class = 'ip_address'`);
    await expect(start()).rejects.toMatchObject({ code: 'PRIVACY.SEED_DIFFERS' });
    await sql(`DELETE FROM app.service_token_grant WHERE service_id = 'SVC-01'`);
    await expect(start()).rejects.toMatchObject({ code: 'PRIVACY.SEED_MISSING' });
  });
});
