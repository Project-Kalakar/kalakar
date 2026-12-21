import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import {
  CreateBucketCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPool, type Pool } from '@kalakar/db';
import { startMinio, startPostgres, type TestMinio, type TestPostgres } from '@kalakar/testing';
import { seal, sealJobs, weeklyProbe } from '../../src/application/anchor.js';
import { previousDay, verifyDay } from '../../src/application/verify.js';
import { lockedStore } from '../../src/infrastructure/lock.js';

const db = 'kalakar_audit',
  Bucket = 'synthetic-audit-anchors',
  region = 'ap-south-1';
const alarm = jest.fn();
let server: TestPostgres;
let pool: Pool;
let minio: TestMinio;
let client: S3Client;
let env: Record<string, string>;
let key: string;
let day: string;
let store: ReturnType<typeof lockedStore>;
const opened: {
  pool?: Pool;
  server?: TestPostgres;
  minio?: TestMinio;
  client?: S3Client;
  store?: typeof store;
} = {};
beforeAll(async () => {
  server = await startPostgres(['DM-17']);
  opened.server = server;
  pool = createPool(server.connection(db, 'kalakar_audit_app'));
  opened.pool = pool;
  minio = await startMinio();
  opened.minio = minio;
  client = new S3Client({
    region,
    endpoint: minio.endpoint,
    forcePathStyle: true,
    credentials: {
      accessKeyId: minio.accessKeyId,
      secretAccessKey: minio.secretAccessKey,
    },
  });
  opened.client = client;
  await client.send(new CreateBucketCommand({ Bucket, ObjectLockEnabledForBucket: true }));
  // Synthetic lifetime in a disposable container only.
  env = {
    KALAKAR_ENV: 'test',
    AUDIT_LOCK_BUCKET: Bucket,
    AUDIT_LOCK_REGION: region,
    AUDIT_LOCK_DAYS: '3100',
    AUDIT_LOCK_ENDPOINT: minio.endpoint,
    AUDIT_LOCK_KEY: minio.accessKeyId,
    AUDIT_LOCK_SECRET: minio.secretAccessKey,
  };
  store = lockedStore(env);
  opened.store = store;
  day = await previousDay(pool);
  key = 'audit_record/' + day + '.json';
}, 180_000);
afterAll(async () => {
  opened.store?.close();
  opened.client?.destroy();
  try {
    await opened.pool?.end();
  } finally {
    await Promise.all([opened.minio?.stop(), opened.server?.stop()]);
  }
});

async function anchors() {
  return (
    await pool.query<{ v: string }>(
      'SELECT s3_version_id AS v FROM app.merkle_anchor WHERE anchor_date=$1',
      [day],
    )
  ).rows;
}

it('locks an empty day before indexing, recovers a lost write response and verifies the same version on retry', async () => {
  const job = sealJobs(pool, env, alarm)[0];
  if (!job) throw new Error('missing anchor job');
  expect(job.name).toBe('audit.seal_day');
  expect(job.every).toEqual({ kind: 'daily', hour: 2, minute: 15 });
  const lost = {
    ...store,
    async confirm(...args: Parameters<typeof store.confirm>) {
      await store.confirm(...args);
      throw new Error('lost');
    },
  };
  await expect(seal(pool, day, lost, alarm)).rejects.toThrow('lost');
  expect(await anchors()).toHaveLength(0);
  const { rows } = await pool.query(
    'SELECT FROM app.audit_day WHERE anchor_date=$1 AND sealed_at IS NOT NULL',
    [day],
  );
  expect(rows).toHaveLength(1);
  const object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
  const digest = await verifyDay(pool, day, alarm);
  expect(JSON.parse((await object.Body?.transformToString()) ?? '')).toEqual({
    table: 'audit_record',
    day,
    count: '0',
    algorithm: 'sha256-rfc6962',
    root: digest.root,
  });
  expect(object.ObjectLockMode).toBe('COMPLIANCE');
  expect(object.ObjectLockRetainUntilDate?.getTime()).toBeGreaterThan(Date.now() + 3099 * 86400000);
  expect(object.VersionId).toBeTruthy();
  await job.run();
  await job.run();
  const probe = jest.fn(store.confirm);
  const sent = jest.spyOn(S3Client.prototype, 'send');
  try {
    await weeklyProbe(pool, { ...store, confirm: probe }, alarm);
    expect(sent.mock.calls.some(([command]) => command instanceof PutObjectCommand)).toBe(true);
  } finally {
    sent.mockRestore();
  }
  expect(probe).toHaveBeenCalledWith(digest, object.VersionId, true);
  expect(await anchors()).toEqual([{ v: object.VersionId }]);
  expect(alarm).not.toHaveBeenCalled();
  await expect(store.confirm({ ...digest, count: '1' }, object.VersionId)).rejects.toThrow(
    'mismatch',
  );
  await expect(store.confirm(digest, 'wrong')).rejects.toThrow('missing or changed');
});

it('alarms on an older gap even when yesterday is safe', async () => {
  const gap = await pool.query<{ day: string }>('SELECT ($1::date - 2)::text AS day', [day]);
  const older = gap.rows[0]?.day;
  if (!older) throw new Error('missing day');
  await seal(pool, older, store, alarm);
  await expect(sealJobs(pool, env, alarm)[0]?.run()).rejects.toThrow('P1');
  expect(alarm).toHaveBeenCalledWith('audit.anchor_failed', { severity: 'P1' });
  const next = await pool.query<{ day: string }>('SELECT ($1::date - 1)::text AS day', [day]);
  const middle = next.rows[0]?.day;
  if (!middle) throw new Error('missing middle');
  await seal(pool, middle, store, alarm);
  await sealJobs(pool, env, alarm)[0]?.run();
  alarm.mockClear();
});

it('refuses a second version even when the original is still protected', async () => {
  await client.send(new PutObjectCommand({ Bucket, Key: key, Body: 'unexpected' }));
  // Before the index is committed there is no expected version to catch a second write.
  const digest = await verifyDay(pool, day, alarm);
  await expect(store.confirm(digest, undefined)).rejects.toThrow('Ambiguous audit evidence');
  await expect(sealJobs(pool, env, alarm)[0]?.run()).rejects.toThrow('P1');
  expect(alarm).toHaveBeenCalledWith('audit.anchor_failed', { severity: 'P1' });
  expect(await anchors()).toHaveLength(1);
});

it('refuses an unprotected version or an unlocked bucket', async () => {
  const earlier = (offset: number) =>
    new Date(Date.parse(day) - offset * 86400000).toISOString().slice(0, 10);
  const old = earlier(5);
  await client.send(
    new PutObjectCommand({ Bucket, Key: 'audit_record/' + old + '.json', Body: 'unprotected' }),
  );
  await expect(seal(pool, old, store, alarm)).rejects.toThrow('unprotected');
  for (const [mode, date, days] of [
    ['GOVERNANCE', earlier(4), 3100],
    ['COMPLIANCE', earlier(3), 1],
  ] as const) {
    const digest = await verifyDay(pool, date, alarm);
    const Body = JSON.stringify({
      table: 'audit_record',
      day: date,
      count: digest.count,
      algorithm: 'sha256-rfc6962',
      root: digest.root,
    });
    await client.send(
      new PutObjectCommand({
        Bucket,
        Key: 'audit_record/' + date + '.json',
        Body,
        ChecksumAlgorithm: 'SHA256',
        ObjectLockMode: mode,
        ObjectLockRetainUntilDate: new Date(Date.now() + days * 86400000),
      }),
    );
    await expect(store.confirm(digest, undefined)).rejects.toThrow('unprotected');
  }
  const unlocked = Bucket + '-unlocked';
  await client.send(new CreateBucketCommand({ Bucket: unlocked }));
  const other = lockedStore({ ...env, AUDIT_LOCK_BUCKET: unlocked });
  try {
    await expect(other.check()).rejects.toThrow();
  } finally {
    other.close();
  }
});

it('requires an explicit retention and refuses local overrides in production', async () => {
  expect(sealJobs(pool, { KALAKAR_ENV: 'development' }, alarm)).toEqual([]);
  expect(() => lockedStore({ ...env, KALAKAR_ENV: 'production' })).toThrow('override');
  expect(() => lockedStore({ ...env, AUDIT_LOCK_DAYS: '1' })).toThrow('retention');
  expect(() => lockedStore({ ...env, AUDIT_LOCK_ENDPOINT: 'https://invalid.example' })).toThrow(
    'Local audit',
  );
  expect(() => lockedStore({ ...env, AUDIT_LOCK_KEY: '' })).toThrow('credentials');
  const production = sealJobs(pool, { KALAKAR_ENV: 'production' }, alarm);
  await expect(production[0]?.run()).rejects.toThrow('P1');
});
