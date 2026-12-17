import { createHash, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import {
  ACCESS,
  ARTISAN_DESK,
  ContractRegistry,
  STAFF,
  VAULT,
  type ArtisanContract,
  type RunningModule,
  type StaffContract,
} from '@kalakar/contracts';
import { createPool } from '@kalakar/db';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  needsElevation,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { Personal, vaultClient } from '@kalakar/privacy';
import { startMinio, startPostgres, type TestMinio, type TestPostgres } from '@kalakar/testing';
import { agreementScans } from '../../src/application/scans.js';
import { ARTISAN } from '../../src/index.js';
import { scanStore } from '../../src/infrastructure/scans.js';

// Signed agreements and their scans, in Artisan's own private bucket (decision 0044). The people and
// documents here are invented.
const DATABASE = 'kalakar_artisan';
const BUCKET = 'kalakar-test-agreements';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const visitor = person();
const founder = person();
/** Not a test account: never sees a test account's artisans. */
const real = person();
let denied: Permission | undefined;

let database: TestPostgres | undefined;
let minio: TestMinio | undefined;
let base: Record<string, string> = {};
const running: RunningModule[] = [];
let registry = new ContractRegistry();

/** Starts Artisan with these settings, in a registry of its own. */
async function start(env: Record<string, string>): Promise<ArtisanContract> {
  const contracts = new ContractRegistry();
  registry = contracts;
  contracts.bind(ACCESS, {
    evaluate: (request) => {
      const { caller, permission } = request;
      const known = [visitor.actor, founder.actor, real.actor].includes(caller.actor);
      if (!known || permission === denied || !permission.startsWith('artisan.')) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: caller.actor,
            correlationId: caller.correlationId,
            isSynthetic: caller.actor !== real.actor,
          },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation: needsElevation(request)
            ? { kind: 'step_up', elevationId: caller.sessionId }
            : { kind: 'none' },
          ...(needsElevation(request) ? { elevatedAt: new Date() } : {}),
        },
      });
    },
  });
  contracts.bind(STAFF, {} as StaffContract);
  contracts.bind(VAULT, {
    tokenise: (_service, { tokenClass, value }) =>
      Promise.resolve({
        token: toDisplayId('tok', newId('tok')),
        bidx: tokenClass === 'phone' ? createHash('sha256').update(value.reveal()).digest() : null,
      }),
    detokenise: () => Promise.reject(new Error('No fixture detokenisation')),
    readOwn: () => Promise.reject(new Error('An artisan is not a buyer')),
    blindIndex: (_service, _class, value) =>
      Promise.resolve(createHash('sha256').update(value.reveal()).digest()),
    consentState: () => Promise.resolve(null),
    principalOf: () => Promise.reject(new Error('not called')),
  });
  const module = await ARTISAN.start({
    env,
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  running.push(module);
  return contracts.resolve(ARTISAN_DESK);
}

let desk: ArtisanContract;

beforeAll(async () => {
  [database, minio] = await Promise.all([startPostgres(['DM-05']), startMinio()]);
  const connection = database.connection(DATABASE, `${DATABASE}_app`);
  base = {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: connection.host,
    KLK_PG_PORT: String(connection.port),
    KLK_PG_TRUST: 'true',
  };
  const s3 = new S3Client({
    endpoint: minio.endpoint,
    region: 'ap-south-1',
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  });
  try {
    await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
  } finally {
    s3.destroy();
  }
  await ARTISAN.seed?.({
    env: {
      ...base,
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
    },
    auditActions: [],
  });
  desk = await start(storage());
}, 180_000);

afterAll(async () => {
  for (const module of running) await module.stop?.();
  await Promise.all([database?.stop(), minio?.stop()]);
});

/** Artisan's settings for the test bucket. */
function storage(over: Record<string, string> = {}): Record<string, string> {
  if (minio === undefined) throw new Error('Expected MinIO');
  return {
    ...base,
    ARTISAN_AGREEMENT_BUCKET: BUCKET,
    ARTISAN_S3_REGION: 'ap-south-1',
    ARTISAN_S3_ENDPOINT: minio.endpoint,
    ARTISAN_S3_ACCESS_KEY_ID: minio.accessKeyId,
    ARTISAN_S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
    ...over,
  };
}

async function verifiedArtisan(): Promise<string> {
  const [cluster] = await desk.listClusters(visitor);
  if (cluster === undefined) throw new Error('Expected the synthetic cluster');
  const applicantId = newUuidV7();
  await desk.captureFieldApplicant(visitor, {
    applicantId,
    clusterId: cluster.id,
    craft: toDisplayId('craft', newId('craft')),
    phone: Personal.of('+9198765' + String(10000 + Math.floor(Math.random() * 89999))),
    fullName: Personal.of('Synthetic Maker'),
    visitedAt: new Date(),
    workObserved: true,
  });
  return desk.approveApplicant(founder, { applicantId, village: 'Synthetic village' });
}

/** An invented document: a scan is any bytes of an allowed type. */
const scan = (bytes = 2048) => randomBytes(bytes);
const rendered = () => createHash('sha256').update(randomBytes(64)).digest('hex');

async function put(
  url: string,
  body: Buffer,
  contentType: string,
  { onlyIfAbsent = true } = {},
): Promise<number> {
  const response = await fetch(url, {
    method: 'PUT',
    body,
    headers: { 'content-type': contentType, ...(onlyIfAbsent ? { 'if-none-match': '*' } : {}) },
  });
  return response.status;
}

function entry(artisan: string, agreementId: string, body: Buffer, contentType = 'image/jpeg') {
  return {
    artisan,
    agreementId,
    templateVersion: 'synthetic.v1',
    locale: 'hi-IN' as const,
    documentHash: rendered(),
    signedForm: 'paper' as const,
    explainedVerbally: true,
    copiesLeftWithArtisan: 2,
    signedAt: new Date(),
    scanBytes: body.length,
    scanType: contentType as 'image/jpeg',
  };
}

describe('a signed agreement’s scan (decision 0044)', () => {
  it('goes to Artisan’s own bucket, once, and is recorded with the agreement', async () => {
    const artisan = await verifiedArtisan();
    const agreementId = newUuidV7();
    const body = scan();
    const ticket = await desk.prepareAgreementScan(visitor, {
      artisan,
      agreementId,
      contentType: 'image/jpeg',
      bytes: body.length,
    });
    expect(ticket.uploadUrl).toContain(`/${BUCKET}/agreements/${artisan}/${agreementId}`);
    expect(ticket.expiresAt.getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
    expect(ticket.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);

    // Not recorded until the scan is there.
    const signed = entry(artisan, agreementId, body);
    await expect(desk.recordAgreement(visitor, signed)).rejects.toMatchObject({
      code: 'ARTISAN.SCAN_MISSING',
    });
    // The signed link takes only what it was signed for: another size is refused.
    expect(await put(ticket.uploadUrl, scan(100), 'image/jpeg')).toBe(403);
    expect(await put(ticket.uploadUrl, body, 'image/png')).toBe(403);
    expect(await put(ticket.uploadUrl, body, 'image/jpeg')).toBe(200);
    // A scan, once sent, is never replaced: not by the link again, nor by one that leaves out
    // "only if absent", which the link was signed with.
    expect(await put(ticket.uploadUrl, body, 'image/jpeg')).toBe(412);
    expect([400, 403]).toContain(
      await put(ticket.uploadUrl, body, 'image/jpeg', { onlyIfAbsent: false }),
    );

    // Sent again with another file's size or type, the first stays and the record is refused.
    await expect(
      desk.recordAgreement(visitor, { ...signed, scanBytes: body.length + 1 }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SCAN_DIFFERS' });
    await expect(
      desk.recordAgreement(visitor, { ...signed, scanType: 'image/png' }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SCAN_DIFFERS' });

    const agreement = await desk.recordAgreement(visitor, signed);
    expect(agreement).toMatchObject({
      artisan,
      agreementId,
      version: 1,
      documentHash: signed.documentHash,
      status: 'active',
    });
    expect(JSON.stringify(agreement)).not.toContain('s3://');
    // Artisan says where the scan is; the hash is the rendered PDF's, as DM-05 §08 says.
    const rows = await database?.asSuperuser(
      DATABASE,
      `SELECT document_ref, encode(document_hash, 'hex') AS hash FROM app.agreement
        WHERE agreement_id = $1`,
      [agreementId],
    );
    expect(rows).toEqual([
      {
        document_ref: `s3://${BUCKET}/agreements/${artisan}/${agreementId}`,
        hash: signed.documentHash,
      },
    ]);
    // The same form again is the same agreement.
    expect(await desk.recordAgreement(visitor, signed)).toEqual(agreement);
  });

  it('is opened briefly, by the founders only, and each opening is audited', async () => {
    const artisan = await verifiedArtisan();
    const agreementId = newUuidV7();
    const body = scan(4096);
    const ticket = await desk.prepareAgreementScan(visitor, {
      artisan,
      agreementId,
      contentType: 'application/pdf',
      bytes: body.length,
    });
    expect(await put(ticket.uploadUrl, body, 'application/pdf')).toBe(200);
    await desk.recordAgreement(visitor, entry(artisan, agreementId, body, 'application/pdf'));

    const link = await desk.openAgreementScan(founder, { artisan, agreementId });
    expect(link.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    expect(link.expiresAt.getTime() - Date.now()).toBeGreaterThan(50_000);
    const opened = await fetch(link.url);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await opened.arrayBuffer()).equals(body)).toBe(true);

    const audits = await database?.asSuperuser(
      DATABASE,
      `SELECT envelope -> 'payload' AS p FROM app.outbox
        WHERE event_type = 'AuditRecorded' AND envelope -> 'payload' ->> 'entity_type' = 'agreement'
          AND envelope -> 'payload' ->> 'entity_id' = $1`,
      [agreementId],
    );
    expect(audits?.map(({ p }) => p)).toEqual([
      expect.objectContaining({
        action: 'scan_opened',
        permission_used: 'artisan.agreement.scan.view',
        elevation: 'step_up',
      }),
    ]);

    // Without the founders' permission, or the artisan's: nothing opens, nothing is audited.
    denied = 'artisan.agreement.scan.view';
    await expect(desk.openAgreementScan(founder, { artisan, agreementId })).rejects.toBeInstanceOf(
      NotPermitted,
    );
    denied = 'artisan.agreement.manage';
    await expect(desk.openAgreementScan(founder, { artisan, agreementId })).rejects.toBeInstanceOf(
      NotPermitted,
    );
    denied = undefined;
    await expect(desk.openAgreementScan(real, { artisan, agreementId })).rejects.toMatchObject({
      code: 'ARTISAN.UNKNOWN',
    });
    const other = await verifiedArtisan();
    await expect(
      desk.openAgreementScan(founder, { artisan: other, agreementId }),
    ).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN_AGREEMENT' });
    await expect(
      desk.openAgreementScan(founder, { artisan, agreementId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN_AGREEMENT' });
    expect(
      await database?.asSuperuser(
        DATABASE,
        `SELECT count(*)::int AS n FROM app.outbox WHERE event_type = 'AuditRecorded'
            AND envelope -> 'payload' ->> 'action' = 'scan_opened'
            AND envelope -> 'payload' ->> 'entity_id' = $1`,
        [agreementId],
      ),
    ).toEqual([{ n: 1 }]);
  });

  it('opens only what is in its own bucket', async () => {
    const artisan = await verifiedArtisan();
    const agreementId = newUuidV7();
    await desk.signAgreement(visitor, {
      ...entry(artisan, agreementId, scan()),
      documentRef: `s3://another-bucket/agreements/${artisan}/${agreementId}`,
    });
    await expect(desk.openAgreementScan(founder, { artisan, agreementId })).rejects.toMatchObject({
      code: 'ARTISAN.SCAN_ELSEWHERE',
    });
  });

  it('takes a PDF, a JPEG or a PNG of at most 20 MB, under the agreement permission', async () => {
    const artisan = await verifiedArtisan();
    const ask = (contentType: string, bytes: number) =>
      desk.prepareAgreementScan(visitor, {
        artisan,
        agreementId: newUuidV7(),
        contentType: contentType as 'image/png',
        bytes,
      });
    await expect(ask('image/png', 20 * 1024 * 1024)).resolves.toMatchObject({});
    for (const [type, bytes] of [
      ['image/gif', 10],
      ['image/png', 0],
      ['image/png', 20 * 1024 * 1024 + 1],
      ['image/png', 1.5],
    ] as const) {
      await expect(ask(type, bytes)).rejects.toMatchObject({ code: 'ARTISAN.BAD_SCAN' });
    }
    await expect(
      desk.prepareAgreementScan(visitor, {
        artisan,
        agreementId: 'not-an-id',
        contentType: 'image/png',
        bytes: 10,
      }),
    ).rejects.toMatchObject({ code: 'ARTISAN.BAD_AGREEMENT' });
    denied = 'artisan.agreement.manage';
    await expect(ask('image/png', 10)).rejects.toBeInstanceOf(NotPermitted);
    await expect(
      desk.recordAgreement(visitor, entry(artisan, newUuidV7(), scan())),
    ).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    await expect(
      desk.prepareAgreementScan(real, {
        artisan,
        agreementId: newUuidV7(),
        contentType: 'image/png',
        bytes: 10,
      }),
    ).rejects.toMatchObject({ code: 'ARTISAN.UNKNOWN' });
  });

  it('signs its links at its own clock: a stale one is refused by the bucket', async () => {
    const artisan = await verifiedArtisan();
    const agreementId = newUuidV7();
    const body = scan();
    if (database === undefined || minio === undefined) throw new Error('Expected the containers');
    const access = registry.resolve(ACCESS);
    const pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
    const store = scanStore(BUCKET, {
      region: 'ap-south-1',
      endpoint: minio.endpoint,
      forcePathStyle: true,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    });
    // As if each link had been asked for a little over its lifetime ago: nothing waits.
    let lateBy = 15 * 60_000 + 5_000;
    const late = agreementScans({
      pool,
      access: () => access,
      vault: vaultClient('SVC-02', () => registry.resolve(VAULT)),
      scans: store,
      now: () => new Date(Date.now() - lateBy),
    });
    try {
      const ticket = await late.prepareAgreementScan(visitor, {
        artisan,
        agreementId,
        contentType: 'image/jpeg',
        bytes: body.length,
      });
      expect(await put(ticket.uploadUrl, body, 'image/jpeg')).toBe(403);
      const fresh = await desk.prepareAgreementScan(visitor, {
        artisan,
        agreementId,
        contentType: 'image/jpeg',
        bytes: body.length,
      });
      expect(await put(fresh.uploadUrl, body, 'image/jpeg')).toBe(200);
      await desk.recordAgreement(visitor, entry(artisan, agreementId, body));

      lateBy = 60_000 + 5_000;
      const stale = await late.openAgreementScan(founder, { artisan, agreementId });
      expect((await fetch(stale.url)).status).toBe(403);
      // The same link asked for now opens.
      const now = await desk.openAgreementScan(founder, { artisan, agreementId });
      expect((await fetch(now.url)).status).toBe(200);
    } finally {
      store.close();
      await pool.end();
    }
  });
});

describe('where scans are kept', () => {
  it('is nowhere when no bucket is set: the health page says so, and every step refuses', async () => {
    const off = await start(base);
    const module = running.at(-1);
    const scansHealth = (of: RunningModule | undefined) =>
      of?.health
        ?.filter(({ name }) => name.startsWith('artisan') && name !== 'artisan-field-intake')
        .map(({ name, off: isOff }) => [name, isOff === true]);
    expect(scansHealth(module)).toEqual([
      ['artisan', false],
      ['artisan-agreements', true],
    ]);
    expect(scansHealth(running[0])).toEqual([
      ['artisan', false],
      ['artisan-agreements', false],
    ]);
    const artisan = await verifiedArtisan();
    await expect(
      off.prepareAgreementScan(visitor, {
        artisan,
        agreementId: newUuidV7(),
        contentType: 'image/png',
        bytes: 10,
      }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SCANS_OFF' });
    await expect(
      off.openAgreementScan(founder, { artisan, agreementId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'ARTISAN.SCANS_OFF' });
    await expect(
      off.recordAgreement(visitor, entry(artisan, newUuidV7(), scan())),
    ).rejects.toMatchObject({ code: 'ARTISAN.SCANS_OFF' });
  });

  it.each<[string, Record<string, string>, string]>([
    ['one of Media’s', { MEDIA_BUCKET: BUCKET }, 'ARTISAN.AGREEMENT_BUCKET_NOT_SEPARATE'],
    [
      'Media’s quarantine',
      { MEDIA_QUARANTINE_BUCKET: BUCKET },
      'ARTISAN.AGREEMENT_BUCKET_NOT_SEPARATE',
    ],
    ['without a region', { ARTISAN_S3_REGION: '' }, 'ARTISAN.AGREEMENT_STORAGE_NOT_CONFIGURED'],
    [
      'without a key',
      { ARTISAN_S3_SECRET_ACCESS_KEY: '' },
      'ARTISAN.AGREEMENT_STORAGE_NOT_CONFIGURED',
    ],
    [
      'a development endpoint in production',
      { KALAKAR_ENV: '' },
      'ARTISAN.AGREEMENT_STORAGE_ENDPOINT_REFUSED',
    ],
    [
      'a link address in production',
      { KALAKAR_ENV: '', ARTISAN_S3_LINK_ENDPOINT: 'http://127.0.0.1:2' },
      'ARTISAN.AGREEMENT_STORAGE_ENDPOINT_REFUSED',
    ],
    [
      'a link address with no storage address of its own',
      { ARTISAN_S3_ENDPOINT: '', ARTISAN_S3_LINK_ENDPOINT: 'http://127.0.0.1:2' },
      'ARTISAN.AGREEMENT_STORAGE_ENDPOINT_REFUSED',
    ],
  ])('refuses to start with %s', async (_what, over, code) => {
    await expect(start(storage(over))).rejects.toMatchObject({ code });
  });

  it('refuses to start on a bucket it cannot reach', async () => {
    await expect(
      start(storage({ ARTISAN_AGREEMENT_BUCKET: 'kalakar-test-missing' })),
    ).rejects.toThrow();
  });

  it('signs browser links with the link address, and only those (decision 0095)', async () => {
    const inside = {
      region: 'ap-south-1',
      endpoint: 'http://minio:9000',
      forcePathStyle: true,
      credentials: { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' },
    };
    const outside = { ...inside, endpoint: 'http://127.0.0.1:9000' };
    const both = scanStore(BUCKET, inside, outside);
    const one = scanStore(BUCKET, inside);
    const at = new Date();
    const upload = {
      key: 'synthetic',
      bytes: 1,
      contentType: 'image/png',
      at,
      lifetimeSeconds: 60,
    };
    try {
      expect(new URL(await both.signUpload(upload)).host).toBe('127.0.0.1:9000');
      expect(new URL(await both.signOpen({ key: 'synthetic', at, lifetimeSeconds: 60 })).host).toBe(
        '127.0.0.1:9000',
      );
      expect(new URL(await one.signUpload(upload)).host).toBe('minio:9000');
    } finally {
      both.close();
      one.close();
    }
  });

  it('takes the link address from the environment in development (decision 0095)', async () => {
    const linked = await start(storage({ ARTISAN_S3_LINK_ENDPOINT: 'http://127.0.0.1:9' }));
    const ticket = await linked.prepareAgreementScan(visitor, {
      artisan: await verifiedArtisan(),
      agreementId: newUuidV7(),
      contentType: 'image/png',
      bytes: 10,
    });
    expect(new URL(ticket.uploadUrl).host).toBe('127.0.0.1:9');
  });
});
