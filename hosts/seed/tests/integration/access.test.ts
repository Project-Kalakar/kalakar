import 'reflect-metadata';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  AUDIT_TRAIL,
  PRIVACY_DESK,
  STAFF,
  VAULT,
  type Bff,
  type ClientInfo,
  type KalakarModule,
  type TokenPair,
} from '@kalakar/contracts';
import { NotPermitted, type Caller } from '@kalakar/permissions';
import { Personal, vaultClient, type Subject } from '@kalakar/privacy';
import { firstAdmin } from '@kalakar/svc-identity';
import {
  mint,
  startMinio,
  startPostgres,
  type TestMinio,
  type TestPostgres,
} from '@kalakar/testing';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import type { App } from 'supertest/types.js';
import { Host, HttpModule, MODULES, type HostConfig } from '../../src/index.js';

// The host with its real modules on the real schemas: the vault, identity and audit, joined only by
// contracts, outboxes and the relay. Every person and value is invented (plan §B14).
let server: TestPostgres;
let minio: TestMinio;
let host: Host;
let app: INestApplication<App>;
let folder: string;
let config: HostConfig;

// The smallest backend there can be: it answers who is calling.
const whoami: KalakarModule = {
  folder: 'services/bff-synthetic',
  start: () => {
    const bff: Bff = {
      name: 'synthetic',
      isPublic: () => false,
      handle: ({ caller }) => Promise.resolve({ status: 200, body: { actor: caller?.actor } }),
    };
    return Promise.resolve({ bffs: [bff] });
  },
};

beforeAll(async () => {
  [server, minio] = await Promise.all([
    startPostgres(['DM-01', 'DM-02', 'DM-05', 'DM-17']),
    startMinio(),
  ]);
  folder = await mkdtemp(path.join(tmpdir(), 'klk-host-'));
  const { host: pgHost, port } = server.connection('kalakar_vault', 'kalakar_vault_app');
  config = {
    http: { host: '127.0.0.1', port: 0 },
    database: (name, role) => server.connection(name, `${name}_${role}`),
    archive: {
      bucket: 'kalakar-archive',
      region: 'ap-south-1',
      endpoint: minio.endpoint,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    },
    createArchiveBucket: true,
    env: {
      KALAKAR_ENV: 'test',
      KLK_PG_HOST: pgHost,
      KLK_PG_PORT: port.toString(),
      KLK_PG_TRUST: 'true',
      VAULT_KEYS: 'local',
      VAULT_LOCAL_MASTER_KEY: randomBytes(32).toString('base64'),
      IDENTITY_JWT_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
      IDENTITY_SECRETS: 'local',
      IDENTITY_LOCAL_SECRETS_KEY: randomBytes(32).toString('base64'),
      IDENTITY_LOCAL_SECRETS_DIR: folder,
    },
  };
  host = new Host({ config, modules: [...MODULES, whoami], log: () => undefined });
  await host.seed();
  await host.load();
  const module = await Test.createTestingModule({
    imports: [HttpModule.with({ gateway: host.gateway(), health: () => host.health() })],
  }).compile();
  app = module.createNestApplication<INestApplication<App>>();
  app.useLogger(false);
  await app.init();
}, 240_000);

afterAll(async () => {
  await app.close();
  await host.stop();
  await Promise.all([server.stop(), minio.stop()]);
  await rm(folder, { recursive: true, force: true });
});

const client = (): ClientInfo => ({
  ip: Personal.of('198.51.100.23'),
  userAgent: Personal.of('Zyxwv Browser/9'),
  correlationId: mint('req').displayId,
});
const contracts = () => host.contracts();
const staff = () => contracts().resolve(STAFF);
/** Every unsent event delivered: the relay's own job, run as the scheduler would. */
const deliver = async () => {
  for (let i = 0; i < 5; i += 1) expect(await host.runJob('outbox-relay')).toBe(true);
};
const count = async (database: string, text: string) =>
  Number((await server.asSuperuser(database, `SELECT count(*) AS n FROM ${text}`))[0]?.['n']);

describe('the host with the vault, identity and audit', () => {
  it('is seeded once, and again without change', async () => {
    const before = await count('kalakar_audit', 'app.audit_action');
    await host.seed();
    expect(await count('kalakar_audit', 'app.audit_action')).toBe(before);
    expect(before).toBeGreaterThan(50);
  });

  it('refuses every token until somebody has signed in', async () => {
    await supertest(app.getHttpServer()).get('/api/synthetic/').expect(401);
    await supertest(app.getHttpServer())
      .get('/api/synthetic/')
      .set('authorization', 'Bearer a.b.c')
      .expect(401);
  });

  it('is ready', async () => {
    await deliver();
    const { body } = (await supertest(app.getHttpServer()).get('/health/ready').expect(200)) as {
      body: { checks: { name: string; ok: boolean }[] };
    };
    const names = JSON.stringify(body);
    for (const name of ['privacy-vault', 'identity', 'audit']) expect(names).toContain(name);
  });
});

// Two people come in and work, from nothing. Node's own clock runs, so a fresh authenticator code
// each time would mean waiting: the code's step is moved back in the row instead.
describe('two people, end to end', () => {
  const PASSWORD = `Qwv ${randomBytes(12).toString('hex')}`;
  const NEXT = `Qwv ${randomBytes(12).toString('hex')}`;
  interface Person {
    email: string;
    password: string;
    secret: string;
    userRef: string;
  }
  let boss: Person;
  let founder: Person;

  const secretOf = (uri: string) => new URL(uri).searchParams.get('secret') ?? '';
  async function codeFor(secret: string): Promise<string> {
    await server.asSuperuser(
      'kalakar_identity',
      `UPDATE app.mfa_enrolment SET last_used_at = NULL WHERE status <> 'revoked'`,
    );
    const { createHmac } = await import('node:crypto');
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = '';
    for (const c of secret) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
    const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
    const mac = createHmac('sha1', key).update(counter).digest();
    const at = (mac.at(-1) ?? 0) & 15;
    return ((mac.readUInt32BE(at) & 0x7fffffff) % 1e6).toString().padStart(6, '0');
  }
  const signIn = async (person: Person): Promise<TokenPair> =>
    staff().signIn(
      {
        email: Personal.of(person.email),
        password: Personal.of(person.password),
        code: await codeFor(person.secret),
      },
      client(),
    );
  async function enter(person: Person): Promise<Caller> {
    const { accessToken } = await signIn(person);
    const { ACCESS_TOKENS } = await import('@kalakar/contracts');
    const who = await contracts().resolve(ACCESS_TOKENS).verify(accessToken);
    if (who?.sessionId === undefined || who.sessionId === null) throw new Error('refused');
    return {
      actor: who.actor,
      onBehalfOf: null,
      sessionId: who.sessionId,
      correlationId: mint('req').displayId,
      userAgentToken: who.userAgentToken ?? null,
    };
  }
  async function elevated(person: Person): Promise<Caller> {
    const caller = await enter(person);
    await staff().stepUp(caller, { code: await codeFor(person.secret) });
    return caller;
  }

  it('the first administrator is made by the command and enrols', async () => {
    const { userRef, otpauthUri } = await firstAdmin(config.env, contracts(), {
      email: 'first.boss@example.test',
      fullName: 'Zyxwv Boss',
      password: PASSWORD,
    });
    boss = {
      email: 'first.boss@example.test',
      password: PASSWORD,
      secret: secretOf(otpauthUri),
      userRef,
    };
    await staff().completeEnrolment(
      {
        email: Personal.of(boss.email),
        password: Personal.of(PASSWORD),
        newPassword: Personal.of(NEXT),
        code: await codeFor(boss.secret),
      },
      client(),
    );
    boss = { ...boss, password: NEXT };
    const { accessToken } = await signIn(boss);
    await supertest(app.getHttpServer())
      .get('/api/synthetic/')
      .set('authorization', `Bearer ${accessToken}`)
      .expect(200, { actor: userRef });
  });

  it('invites the other, who enrols', async () => {
    const { token } = await staff().invite(await enter(boss), {
      email: Personal.of('other.founder@example.test'),
      roleName: 'FOUNDER',
    });
    const enrolment = await staff().acceptInvitation(
      { token, password: Personal.of(PASSWORD), fullName: Personal.of('Zyxwv Founder') },
      client(),
    );
    founder = {
      email: 'other.founder@example.test',
      password: PASSWORD,
      secret: secretOf(enrolment.otpauthUri),
      userRef: enrolment.userRef,
    };
    await staff().completeEnrolment(
      {
        email: Personal.of(founder.email),
        password: Personal.of(PASSWORD),
        code: await codeFor(founder.secret),
      },
      client(),
    );
    await expect(signIn(founder)).resolves.toBeDefined();
  });

  it('a person’s real value is read only by someone who has stepped up, and it is logged', async () => {
    const buyer: Subject = { type: 'buyer', ref: mint('user').id };
    const vault = vaultClient('SVC-17', () => contracts().resolve(VAULT));
    const caller = await elevated(founder);
    const { token } = await vault.tokenise({
      subject: buyer,
      tokenClass: 'full_name',
      value: Personal.of('Zyxwv Buyer'),
      authority: {
        context: {
          actor: caller.actor,
          correlationId: caller.correlationId,
          isSynthetic: true,
        },
        permissionUsed: 'support.ticket.handle',
        granted: { via: 'direct_grant' },
        elevation: { kind: 'none' },
      },
    });
    const read = (who: Caller) =>
      vault.detokenise({ token, purpose: 'answer a ticket', caller: who });
    expect(await read(await enter(founder))).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NO_STEP_UP',
    });
    const result = await read(caller);
    expect(result.kind === 'value' && result.value.reveal()).toBe('Zyxwv Buyer');
    await staff().signOut(caller);
    expect(await read(caller)).toEqual({
      kind: 'not_permitted',
      reason: 'PRIVACY.NO_PERMISSION',
    });
    const rows = await server.asSuperuser(
      'kalakar_vault',
      `SELECT outcome, actor FROM app.detokenisation_log WHERE token = $1 ORDER BY recorded_at`,
      [token],
    );
    expect(rows.map((r) => r['outcome'])).toEqual(['not_permitted', 'value', 'not_permitted']);
    expect(new Set(rows.map((r) => r['actor']))).toEqual(new Set([founder.userRef]));
  });

  it('an erasure takes both of them, and neither alone', async () => {
    const buyer: Subject = { type: 'buyer', ref: mint('user').id };
    const bossCaller = await elevated(boss);
    const vault = vaultClient('SVC-17', () => contracts().resolve(VAULT));
    await vault.tokenise({
      subject: buyer,
      tokenClass: 'email',
      value: Personal.of('erase.me@example.test'),
      authority: {
        context: {
          actor: bossCaller.actor,
          correlationId: bossCaller.correlationId,
          isSynthetic: true,
        },
        permissionUsed: 'support.ticket.handle',
        granted: { via: 'direct_grant' },
        elevation: { kind: 'none' },
      },
    });
    const desk = contracts().resolve(PRIVACY_DESK);
    const { requestRef } = await desk.lodge(bossCaller, {
      subject: buyer,
      type: 'erasure',
      receivedAt: new Date(Date.now() - 1000),
      dueAt: new Date(Date.now() + 86_400_000),
    });
    await desk.assessScope(bossCaller, requestRef);
    await expect(desk.approve(bossCaller, requestRef)).rejects.toMatchObject({
      code: 'PRIVACY.SAME_PERSON',
    });
    await expect(desk.approve(await enter(founder), requestRef)).rejects.toThrow(NotPermitted);
    await desk.approve(await elevated(founder), requestRef);
    // SVC-15 is stage 2: until it can be told, no key is destroyed.
    await expect(desk.execute(bossCaller, requestRef)).rejects.toMatchObject({
      code: 'PRIVACY.SUPPRESSION_UNAVAILABLE',
    });
  });

  it('every change reached the audit trail, once, and nothing was parked', async () => {
    await deliver();
    for (const database of ['kalakar_vault', 'kalakar_identity']) {
      expect(await count(database, `app.outbox WHERE status <> 'sent'`)).toBe(0);
    }
    const produced =
      (await count('kalakar_vault', `app.outbox WHERE event_type = 'AuditRecorded'`)) +
      (await count('kalakar_identity', `app.outbox WHERE event_type = 'AuditRecorded'`));
    expect(await count('kalakar_audit', 'app.audit_record')).toBe(produced);
    expect(produced).toBeGreaterThan(15);
    expect(await count('kalakar_vault', 'app.processed_event')).toBe(2); // UserRegistered, twice
  });

  it('a founder reads the trail of a person and of a thing', async () => {
    const trail = contracts().resolve(AUDIT_TRAIL);
    const viewer = await enter(founder);
    const { lines } = await trail.byPerson(viewer, { person: founder.userRef, as: 'actor' });
    const actions = lines.map((l) => `${l.entityType}.${l.action}`);
    expect(actions).toContain('invitation.accepted');
    expect(actions).toContain('rights_request.approved');
    const approved = lines.find((l) => l.action === 'approved');
    expect(approved).toMatchObject({ elevation: 'step_up', service: 'SVC-20' });
    expect(approved?.ipToken).toMatch(/^tok_/);
    expect(approved?.userAgentToken).toMatch(/^tok_/);
    const story = await trail.byEntity(viewer, {
      entityType: 'user_account',
      entityId: founder.userRef,
    });
    expect(story.lines.map((l) => l.action)).toEqual(['activated', 'registered']);
  });

  it('no personal value is in any of the three databases', async () => {
    const needles = ['Zyxwv', 'example.test', '198.51.100.23', NEXT, PASSWORD, boss.secret];
    for (const database of ['kalakar_vault', 'kalakar_identity', 'kalakar_audit']) {
      const tables = await server.asSuperuser(
        database,
        `SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace
          AND relkind IN ('r', 'p') AND NOT relispartition`,
      );
      for (const { relname } of tables) {
        for (const needle of needles) {
          const hex = Buffer.from(needle).toString('hex');
          const found = await server.asSuperuser(
            database,
            `SELECT 1 FROM app.${String(relname)} t
              WHERE t::text ILIKE '%' || $1 || '%' OR t::text ILIKE '%' || $2 || '%' LIMIT 1`,
            [needle, hex],
          );
          expect([database, relname, needle === NEXT ? 'password' : needle, found]).toEqual([
            database,
            relname,
            needle === NEXT ? 'password' : needle,
            [],
          ]);
        }
      }
    }
  });
});
