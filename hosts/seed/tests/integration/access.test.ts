import 'reflect-metadata';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import {
  CreateBucketCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutBucketVersioningCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals';
import {
  ARTISAN_DESK,
  AUDIT_TRAIL,
  MEDIA_DESK,
  PRIVACY_DESK,
  STAFF,
  VAULT,
  type Bff,
  type ClientInfo,
  type KalakarModule,
  type MediaIntakeTerms,
  type TokenPair,
} from '@kalakar/contracts';
import {
  ADMIN_ACCESS_COOKIE,
  ADMIN_REQUEST_HEADER,
  adminOperations,
} from '@kalakar/contracts/admin';
import { createMongo } from '@kalakar/mongo';
import { INR, fromMinor } from '@kalakar/money';
import { NotPermitted, type Caller } from '@kalakar/permissions';
import { Personal, vaultClient, type Subject } from '@kalakar/privacy';
import { firstAdmin } from '@kalakar/svc-identity';
import {
  mint,
  startMinio,
  startMongo,
  startPostgres,
  type TestMinio,
  type TestMongo,
  type TestPostgres,
} from '@kalakar/testing';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import type { App } from 'supertest/types.js';
import { Host, HttpModule, MODULES, type HostConfig } from '../../src/index.js';
import { greyPng } from '../support/png.js';

// The host with its real modules on the real schemas: the vault, identity and audit, joined only by
// contracts, outboxes and the relay. Every person and value is invented (plan §B14).
let server: TestPostgres;
let minio: TestMinio;
let mediaDb: TestMongo;
let host: Host;
let app: INestApplication<App>;
let folder: string;
const logged: string[] = [];
let config: HostConfig;
const quarantineBucket = 'kalakar-test-quarantine';
const mediaBucket = 'kalakar-test-media';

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
  [server, minio, mediaDb] = await Promise.all([
    startPostgres([
      'DM-01',
      'DM-02',
      'DM-03',
      'DM-04',
      'DM-05',
      'DM-06',
      'DM-07',
      'DM-08',
      'DM-09',
      'DM-11',
      'DM-12',
      'DM-13',
      'DM-17',
      'DM-18',
    ]),
    startMinio(),
    startMongo(['DM-15']),
  ]);
  const s3 = new S3Client({
    endpoint: minio.endpoint,
    region: 'ap-south-1',
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  });
  try {
    await s3.send(new CreateBucketCommand({ Bucket: quarantineBucket }));
    await s3.send(new CreateBucketCommand({ Bucket: mediaBucket }));
    await s3.send(
      new PutBucketVersioningCommand({
        Bucket: mediaBucket,
        VersioningConfiguration: { Status: 'Enabled' },
      }),
    );
  } finally {
    s3.destroy();
  }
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
      MEDIA_MONGODB_URI: mediaDb.appUri('DM-15', 'kalakar_media'),
      MEDIA_QUARANTINE_BUCKET: quarantineBucket,
      MEDIA_BUCKET: mediaBucket,
      MEDIA_S3_REGION: 'ap-south-1',
      MEDIA_S3_ENDPOINT: minio.endpoint,
      MEDIA_S3_ACCESS_KEY_ID: minio.accessKeyId,
      MEDIA_S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
      ARTISAN_CLUSTER_SEED: JSON.stringify([
        {
          code: 'TEST',
          name: 'Synthetic cluster',
          stateCode: 'HP',
          district: 'Synthetic district',
          batchWeekday: 3,
          openedAt: '2026-12-01',
        },
      ]),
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
  host = new Host({
    config,
    modules: [...MODULES, whoami],
    log: (level, event, fields) => {
      logged.push(JSON.stringify([level, event, fields]));
    },
  });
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
  await Promise.all([server.stop(), minio.stop(), mediaDb.stop()]);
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
/** Everything the event archive holds. */
async function archiveText(): Promise<string> {
  const s3 = new S3Client({
    endpoint: minio.endpoint,
    region: 'ap-south-1',
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  });
  try {
    const { Contents = [] } = await s3.send(
      new ListObjectsV2Command({ Bucket: config.archive.bucket }),
    );
    const bodies = await Promise.all(
      Contents.map(async ({ Key }) => {
        const { Body } = await s3.send(
          new GetObjectCommand({ Bucket: config.archive.bucket, Key }),
        );
        return (await Body?.transformToString('utf-8')) ?? '';
      }),
    );
    return bodies.join('\n');
  } finally {
    s3.destroy();
  }
}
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
  // Each step hashes passwords and crosses several containers: how long that takes is the
  // machine's, not a result. A busy laptop took over five seconds for the first (session 14).
  jest.setTimeout(60_000);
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
  const MAKER_PHONE = '+919876501001';
  const MAKER_NAME = 'Synthetic Confidential Maker';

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
    // SVC-15 does not run in this host: until it can be told, no key is destroyed.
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

  it('routes field verification and vault consent, and binds payout approval to its terms', async () => {
    const desk = contracts().resolve(ARTISAN_DESK);
    const intake = await elevated(boss);
    const review = await elevated(founder);
    const [cluster] = await desk.listClusters(intake);
    if (cluster === undefined) throw new Error('Expected the synthetic cluster');
    const applicantId = mint('artisan').id;
    const craft = mint('craft').displayId;
    const phone = MAKER_PHONE;
    const legalName = MAKER_NAME;
    const assignments = await count('kalakar_identity', 'app.role_assignment');
    await desk.captureFieldApplicant(intake, {
      applicantId,
      clusterId: cluster.id,
      craft,
      phone: Personal.of(phone),
      fullName: Personal.of(legalName),
      visitedAt: new Date(),
      workObserved: true,
    });
    const artisan = await desk.approveApplicant(review, {
      applicantId,
      village: 'Synthetic village',
    });
    await deliver();
    // 0115. A field visit alone gives no login and no completed grant.
    expect(
      await count('kalakar_identity', "app.processed_event WHERE event_type = 'ArtisanVerified'"),
    ).toBe(0);
    expect(await count('kalakar_identity', 'app.role_assignment')).toBe(assignments);
    expect(
      await server.asSuperuser(
        'kalakar_artisan',
        `SELECT user_ref, phone_token, full_name_token FROM app.artisan WHERE artisan_id = $1`,
        [applicantId],
      ),
    ).toMatchObject([
      {
        user_ref: null,
        phone_token: expect.stringMatching(/^tok_/),
        full_name_token: expect.stringMatching(/^tok_/),
      },
    ]);
    for (const table of ['app.applicant', 'app.artisan', 'app.outbox']) {
      expect(
        await server.asSuperuser(
          'kalakar_artisan',
          `SELECT 1 FROM ${table} t WHERE t::text LIKE '%' || $1 || '%' OR t::text LIKE '%' || $2 || '%'`,
          [legalName, phone],
        ),
      ).toEqual([]);
    }

    const initial = {
      artisan,
      craft,
      rateId: mint('artisan').id,
      rate: fromMinor(80000n, INR),
      traderBenchmark: fromMinor(60000n, INR),
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo: null,
      reasonCode: null,
    };
    await desk.recordPayoutRate(intake, initial);
    const reduced = {
      ...initial,
      rateId: mint('artisan').id,
      rate: fromMinor(75000n, INR),
      reasonCode: 'RATE.SYNTHETIC',
    };
    const { requestId } = await desk.requestPayoutDecrease(
      intake,
      reduced,
      'Synthetic rate proposal',
    );
    await expect(
      staff().decideApproval(intake, { requestId, decision: 'approved' }),
    ).rejects.toMatchObject({
      code: 'APPROVAL.SAME_PERSON',
    });
    await staff().decideApproval(review, { requestId, decision: 'approved' });
    expect(await desk.recordPayoutRate(intake, reduced, requestId)).toMatchObject({
      changeKind: 'decrease',
      approvedBy: review.actor,
    });

    const statusChange = { artisan, status: 'paused', reasonCode: 'ARTISAN.SYNTHETIC' } as const;
    await expect(desk.setStatus(await enter(boss), statusChange)).rejects.toThrow(NotPermitted);
    await desk.setStatus(review, statusChange);
    const profile = { displayName: 'Synthetic Workshop', village: null, story: null };
    await expect(desk.setPublicProfile(review, artisan, profile)).rejects.toThrow(
      'ARTISAN.DISPLAY_CONSENT_REQUIRED',
    );
    const vault = contracts().resolve(PRIVACY_DESK);
    await vault.draftNotice(review, {
      purpose: 'platform_display',
      version: 1,
      locale: 'en-IN',
      text: 'Synthetic profile consent notice for this test.',
    });
    await vault.draftNotice(review, {
      purpose: 'platform_display',
      version: 1,
      locale: 'hi-IN',
      text: 'परीक्षण के लिए सहमति सूचना।',
    });
    await vault.publishNotice(review, {
      purpose: 'platform_display',
      version: 1,
      effectiveFrom: new Date(),
    });
    const consent = {
      artisan,
      purpose: 'platform_display',
      locale: 'en-IN',
      channel: 'admin_console',
    } as const;
    await desk.recordConsent(review, { ...consent, decision: 'granted' });
    await deliver();
    await desk.setPublicProfile(review, artisan, profile);
    await desk.recordConsent(review, { ...consent, decision: 'withdrawn' });
    await deliver();
    const profiles = await server.asSuperuser(
      'kalakar_artisan',
      `SELECT envelope -> 'payload' AS payload FROM app.outbox
        WHERE aggregate_id = $1 AND event_type = 'PublicProfileChanged' ORDER BY outbox_id`,
      [artisan],
    );
    // Version 2: under which consent, and why it was emptied (decision 0060).
    expect(profiles).toEqual([
      {
        payload: {
          public_display_name: profile.displayName,
          public_village: null,
          public_story: null,
          consent_seq: 1,
          withheld_reason: null,
        },
      },
      {
        payload: {
          public_display_name: null,
          public_village: null,
          public_story: null,
          consent_seq: 2,
          withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
        },
      },
    ]);
    // Delivered whole, archived without the name (decision 0034).
    const archived = await archiveText();
    expect(archived).toContain('PublicProfileChanged');
    expect(archived).not.toContain(profile.displayName);
    expect(await count('kalakar_artisan', "app.outbox WHERE status <> 'sent'")).toBe(0);

    // Likeness (1.34): the vault's decision reaches Media's mirror, for the principal it names.
    for (const [locale, text] of [
      ['en-IN', 'Synthetic likeness consent notice for this test.'],
      ['hi-IN', 'परीक्षण के लिए छवि सहमति सूचना।'],
    ] as const) {
      await vault.draftNotice(review, { purpose: 'likeness', version: 1, locale, text });
    }
    await vault.publishNotice(review, {
      purpose: 'likeness',
      version: 1,
      effectiveFrom: new Date(),
    });
    const likeness = { ...consent, purpose: 'likeness' } as const;
    const mirror = createMongo({ uri: mediaDb.rootUri, database: 'kalakar_media' });
    try {
      const decisionOf = async () => {
        const [announced] = await server.asSuperuser(
          'kalakar_vault',
          `SELECT envelope -> 'payload' ->> 'principal_id' AS principal FROM app.outbox
            WHERE event_type IN ('ConsentRecorded', 'ConsentWithdrawn')
              AND envelope -> 'payload' ->> 'purpose_code' = 'likeness'
            ORDER BY outbox_id DESC LIMIT 1`,
        );
        return mirror.db.collection<{ _id: string; decision: string }>('likeness_consent').findOne({
          _id: typeof announced?.['principal'] === 'string' ? announced['principal'] : '',
        });
      };
      await desk.recordConsent(review, { ...likeness, decision: 'granted' });
      await deliver();
      expect(await decisionOf()).toMatchObject({ decision: 'granted' });
      await desk.recordConsent(review, { ...likeness, decision: 'withdrawn' });
      await deliver();
      expect(await decisionOf()).toMatchObject({ decision: 'withdrawn' });
    } finally {
      await mirror.close();
    }
  }, 90_000);

  it('requires an approved intake rule and receives a signed image through the admin API', async () => {
    const media = contracts().resolve(MEDIA_DESK);
    const requester = await elevated(boss);
    const approver = await elevated(founder);
    const terms: MediaIntakeTerms = {
      version: 1,
      sessionLifetimeSeconds: 1800,
      maxImageBytes: 20971520,
      maxDocumentBytes: 10485760,
      gates: { resolution: { threshold: 1080, detectorVersion: 'resolution.short_edge.v1' } },
      variantProfiles: [
        { profile: 'tiny', longEdgePx: 96 },
        { profile: 'thumb', longEdgePx: 240 },
        { profile: 'card', longEdgePx: 640 },
        { profile: 'detail', longEdgePx: 1280 },
        { profile: 'zoom', longEdgePx: 2048 },
      ],
    };
    // One grey pixel, made by sharp. The one-pixel PNG this test used before is refused by libpng
    // as unreadable, so 1.32's pipeline rejects it as corrupt before any gate.
    const body = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNoaGgAAAMEAYEezv+mAAAAAElFTkSuQmCC',
      'base64',
    );
    const draft = {
      uploadId: mint('asset').id,
      usage: 'piece_primary',
      subjectId: mint('piece').id,
      depictsPerson: false,
      contentType: 'image/png',
      bytes: body.length,
    } as const;
    const approval = await media.requestIntakeRule(requester, {
      terms,
      justification: 'Synthetic Media policy',
    });
    await expect(media.openUpload(requester, draft)).rejects.toMatchObject({
      code: 'MEDIA.INTAKE_RULE_REQUIRED',
    });
    await expect(
      staff().decideApproval(requester, { requestId: approval.requestId, decision: 'approved' }),
    ).rejects.toMatchObject({ code: 'APPROVAL.SAME_PERSON' });
    await staff().decideApproval(approver, { requestId: approval.requestId, decision: 'approved' });
    await expect(
      media.publishIntakeRule(requester, {
        terms: { ...terms, maxImageBytes: terms.maxImageBytes + 1 },
        approvalId: approval.requestId,
      }),
    ).rejects.toMatchObject({ decision: { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' } });
    await media.publishIntakeRule(requester, { terms, approvalId: approval.requestId });
    await expect(
      media.openUpload(requester, { ...draft, bytes: terms.maxImageBytes + 1 }),
    ).rejects.toMatchObject({ code: 'MEDIA.SIZE_EXCEEDED' });
    await expect(
      media.openUpload(requester, { ...draft, usage: 'artisan_portrait' }),
    ).rejects.toMatchObject({ code: 'MEDIA.BAD_LIKENESS' });

    const auth = await signIn(boss);
    const post = (route: string) =>
      supertest(app.getHttpServer())
        .post('/api/admin' + route)
        .set('Cookie', `${ADMIN_ACCESS_COOKIE}=${auth.accessToken}`)
        .set(ADMIN_REQUEST_HEADER, '1');
    const opened = await post('/media/uploads/open').send(draft).expect(200);
    const ticket = adminOperations.openMediaUpload.output.parse(opened.body);
    const { upload } = ticket;
    if (upload === null) throw new Error('Expected an upload URL');
    expect(ticket.ruleVersion).toBe(1);
    const signed = new URL(upload.url).searchParams;
    expect(signed.get('X-Amz-Expires')).toBe('1800');
    expect(signed.get('X-Amz-SignedHeaders')?.split(';')).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'if-none-match']),
    );
    expect(
      (
        await fetch(upload.url, {
          method: 'PUT',
          headers: upload.headers,
          body: Buffer.alloc(body.length - 1),
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await fetch(upload.url, {
          method: 'PUT',
          headers: { ...upload.headers, 'Content-Type': 'image/jpeg' },
          body,
        })
      ).ok,
    ).toBe(false);
    await expect(media.confirmUpload(approver, draft.uploadId)).rejects.toMatchObject({
      code: 'MEDIA.UNKNOWN_UPLOAD',
    });
    expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body })).ok).toBe(
      true,
    );
    expect((await fetch(upload.url, { method: 'PUT', headers: upload.headers, body })).status).toBe(
      412,
    );
    const confirmed = await post('/media/uploads/confirm')
      .send({ uploadId: draft.uploadId })
      .expect(200);
    const received = adminOperations.confirmMediaUpload.output.parse(confirmed.body);
    expect(received).toMatchObject({
      state: 'received',
      assetRef: ticket.assetRef,
      ruleVersion: 1,
    });
    expect(await media.confirmUpload(requester, draft.uploadId)).toEqual(received);

    const short = { ...terms, version: 2, sessionLifetimeSeconds: 2 };
    const later = await media.requestIntakeRule(requester, {
      terms: short,
      justification: 'Synthetic expiry policy',
    });
    await staff().decideApproval(approver, { requestId: later.requestId, decision: 'approved' });
    await media.publishIntakeRule(requester, { terms: short, approvalId: later.requestId });
    const late = await media.openUpload(requester, { ...draft, uploadId: mint('asset').id });
    expect(late.ruleVersion).toBe(2);
    await delay(2200);
    expect(await host.runJob('media-upload-expiry')).toBe(true);
    expect(await media.confirmUpload(requester, late.uploadId)).toMatchObject({ state: 'expired' });
    await deliver();
    const { lines } = await contracts().resolve(AUDIT_TRAIL).byEntity(approver, {
      entityType: 'media_upload_session',
      entityId: draft.uploadId,
    });
    expect(lines.map(({ action }) => action).sort()).toEqual(['opened', 'received']);

    // The pipeline (1.32): a one-pixel picture is made safe, then fails the floor of version 1.
    const mediaRoot = createMongo({ uri: mediaDb.rootUri, database: 'kalakar_media' });
    try {
      const session = await mediaRoot.db
        .collection<{ _id: string; asset_id: string }>('upload_session')
        .findOne({ _id: draft.uploadId });
      const assetId = session?.asset_id ?? '';
      expect(await host.runJob('media-intake')).toBe(true);
      expect(
        await mediaRoot.db.collection<{ _id: string }>('asset').findOne({ _id: assetId }),
      ).toMatchObject({
        state: 'rejected',
        rejection: { stage: 'gate', reason_codes: ['MEDIA.RESOLUTION_BELOW_FLOOR'] },
        sanitisation: { arrived_with_location: false },
        master: { width_px: 1, height_px: 1 },
      });
      await deliver();
      const trail = await contracts().resolve(AUDIT_TRAIL).byEntity(approver, {
        entityType: 'media_asset',
        entityId: assetId,
      });
      expect(trail.lines.map(({ action, actor }) => [action, actor]).sort()).toEqual([
        ['rejected', 'system:media.pipeline'],
        ['sanitised', 'system:media.pipeline'],
      ]);

      // Review (1.33): a full-size picture passes its gate and waits; the other founder approves it.
      const normal = {
        ...terms,
        version: 3,
        video: {
          minShortEdgePx: 720,
          maxBytes: 1024,
          maxDurationMs: 5000,
          detectorVersion: 'video.measurements.v1',
        },
      };
      const third = await media.requestIntakeRule(requester, {
        terms: normal,
        justification: 'Synthetic Media policy',
      });
      await staff().decideApproval(approver, { requestId: third.requestId, decision: 'approved' });
      await media.publishIntakeRule(requester, { terms: normal, approvalId: third.requestId });
      // Synthetic bytes exercise the full authenticated multipart path through MinIO.
      const clip = {
        ...draft,
        action: 'open',
        usage: 'piece_video',
        contentType: 'video/mp4',
        uploadId: mint('asset').id,
        bytes: 3,
      };
      const video = async (data: object) =>
        adminOperations.videoUpload.output.parse(
          (await post('/media/video').send(data).expect(200)).body,
        );
      expect((await video(clip)).state).toBe('open');
      const signedPart = await video({ action: 'part', uploadId: clip.uploadId, partNumber: 1 });
      if (!signedPart.part) throw new Error('Missing video part');
      expect((await fetch(signedPart.part.url, { method: 'PUT', body: Buffer.alloc(3) })).ok).toBe(
        true,
      );
      const receivedClip = await video({ action: 'complete', uploadId: clip.uploadId });
      expect(receivedClip.state).toBe('received');
      expect(await video({ action: 'complete', uploadId: clip.uploadId })).toEqual(receivedClip);
      expect(await host.runJob('media-video-intake')).toBe(true);
      expect(
        await mediaRoot.db.collection('asset').findOne({ upload_session_id: clip.uploadId }),
      ).toMatchObject({
        state: 'rejected',
        rejection: { stage: 'intake', reason_codes: ['MEDIA.UNSUPPORTED_FORMAT'] },
      });
      const picture = greyPng(1100, 1100);
      const full = { ...draft, uploadId: mint('asset').id, bytes: picture.length };
      const ticketed = adminOperations.openMediaUpload.output.parse(
        (await post('/media/uploads/open').send(full).expect(200)).body,
      );
      if (ticketed.upload === null) throw new Error('Expected an upload URL');
      const put = await fetch(ticketed.upload.url, {
        method: 'PUT',
        headers: ticketed.upload.headers,
        body: new Uint8Array(picture),
      });
      expect(put.status).toBe(200);
      await post('/media/uploads/confirm').send({ uploadId: full.uploadId }).expect(200);
      expect(await host.runJob('media-intake')).toBe(true);
      const theirs = await signIn(founder);
      const asFounder = (method: 'get' | 'post', route: string) =>
        supertest(app.getHttpServer())
          [method]('/api/admin' + route)
          .set('Cookie', `${ADMIN_ACCESS_COOKIE}=${theirs.accessToken}`)
          .set(ADMIN_REQUEST_HEADER, '1');
      const queue = adminOperations.mediaReviewQueue.output.parse(
        (await asFounder('get', '/media/review/queue').expect(200)).body,
      );
      const item = queue.find(({ assetRef }) => assetRef === ticketed.assetRef);
      expect(item).toMatchObject({ state: 'awaiting_review', preview: { width: 1100 } });
      expect((await fetch(item?.preview?.url ?? '')).status).toBe(200);
      const own = await post('/media/review/decide')
        .send({ assetRef: ticketed.assetRef, decision: 'approve' })
        .expect(403);
      expect(own.body).toMatchObject({ code: 'MEDIA.REVIEWER_IS_UPLOADER' });
      const decided = adminOperations.decideMediaAsset.output.parse(
        (
          await asFounder('post', '/media/review/decide')
            .send({ assetRef: ticketed.assetRef, decision: 'approve' })
            .expect(200)
        ).body,
      );
      expect(decided).toMatchObject({ state: 'approved', review: { decidedBy: founder.userRef } });
      const reviewed = await mediaRoot.db
        .collection<{ _id: string; asset_id: string }>('upload_session')
        .findOne({ _id: full.uploadId });
      await deliver();
      const approvedTrail = await contracts()
        .resolve(AUDIT_TRAIL)
        .byEntity(approver, {
          entityType: 'media_asset',
          entityId: reviewed?.asset_id ?? '',
        });
      expect(approvedTrail.lines.map(({ action }) => action).sort()).toEqual([
        'approved',
        'queued_for_review',
        'sanitised',
      ]);
      // Asset events (1.35): relayed from Media's outbox and archived, the rejection and approval.
      const archived = await archiveText();
      expect(archived).toContain('AssetRejected');
      expect(archived).toContain('AssetApproved');
      expect(
        await mediaRoot.db
          .collection('outbox')
          .countDocuments({ topic: 'kalakar.platform.media.v1', status: { $ne: 'sent' } }),
      ).toBe(0);
    } finally {
      await mediaRoot.close();
    }
  }, 120_000);

  // Last, so that it searches what everything above has written (checklist 1.71 does it for the site).
  it('no personal value is in any database, in the event archive or in the log', async () => {
    await deliver();
    const needles = [
      'Zyxwv',
      'example.test',
      '198.51.100.23',
      NEXT,
      PASSWORD,
      boss.secret,
      founder.secret,
      MAKER_NAME,
      MAKER_PHONE.slice(3),
    ];
    const secrets = new Set([NEXT, PASSWORD, boss.secret, founder.secret]);
    const shown = (needle: string) => (secrets.has(needle) ? 'a secret' : needle);
    const inText = (text: string) =>
      needles.filter((needle) => {
        const lower = text.toLowerCase();
        return (
          lower.includes(needle.toLowerCase()) ||
          lower.includes(Buffer.from(needle).toString('hex')) ||
          text.includes(Buffer.from(needle).toString('base64').replace(/=+$/, ''))
        );
      });

    const found: string[] = [];
    const databases = await server.asSuperuser(
      'postgres',
      `SELECT datname FROM pg_database WHERE datname LIKE 'kalakar%' ORDER BY 1`,
    );
    const searched = databases.map(({ datname }) => String(datname));
    expect(searched).toEqual([
      'kalakar_artisan',
      'kalakar_audit',
      'kalakar_availability',
      'kalakar_corporate',
      'kalakar_eng_commission',
      'kalakar_eng_corporate',
      'kalakar_eng_order',
      'kalakar_eng_payout',
      'kalakar_eng_pricing',
      'kalakar_eng_promise',
      'kalakar_hub',
      'kalakar_identity',
      'kalakar_ledger',
      'kalakar_logistics',
      'kalakar_order',
      'kalakar_payment',
      'kalakar_piece',
      'kalakar_provenance',
      'kalakar_vault',
    ]);
    let rows = 0;
    for (const database of searched) {
      const tables = await server.asSuperuser(
        database,
        `SELECT relname FROM pg_class WHERE relnamespace = 'app'::regnamespace
          AND relkind IN ('r', 'p') AND NOT relispartition`,
      );
      for (const { relname } of tables) {
        const table = String(relname);
        const all = await server.asSuperuser(database, `SELECT t::text AS row FROM app.${table} t`);
        rows += all.length;
        for (const needle of inText(all.map(({ row }) => String(row)).join(' '))) {
          found.push(`${database}.${table}: ${shown(needle)}`);
        }
      }
    }
    const media = createMongo({ uri: mediaDb.rootUri, database: 'kalakar_media' });
    try {
      for (const { collectionName } of await media.db.collections()) {
        const all = await media.db.collection(collectionName).find().toArray();
        rows += all.length;
        for (const needle of inText(JSON.stringify(all))) {
          found.push(`kalakar_media.${collectionName}: ${shown(needle)}`);
        }
      }
    } finally {
      await media.close();
    }
    for (const needle of inText(await archiveText())) found.push(`archive: ${shown(needle)}`);
    for (const needle of inText(logged.join(' '))) found.push(`log: ${shown(needle)}`);
    expect(found).toEqual([]);
    expect(rows).toBeGreaterThan(300);
    expect(logged.length).toBeGreaterThan(5);
  }, 120_000);
});
