import 'reflect-metadata';
import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Host, HttpModule, MODULES, type HostConfig } from '@kalakar/host-seed';
import { HTTP_OPTIONS, securityHeaders } from '@kalakar/svc-gateway';
import { firstAdmin } from '@kalakar/svc-identity';
import { CreateBucketCommand, PutBucketVersioningCommand, S3Client } from '@aws-sdk/client-s3';
import { startMinio, startMongo, startPostgres, type TestMongo } from '@kalakar/testing';
import { NestFactory } from '@nestjs/core';

/** The host with every module the console uses. Media, which needs MongoDB, when asked for. */
export async function startAdminHost(port = 0, { media = false } = {}) {
  const [database, minio, mediaDb] = await Promise.all([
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
    media ? startMongo(['DM-10', 'DM-15', 'DM-16']) : Promise.resolve<TestMongo | null>(null),
  ]);
  const storage = {
    MEDIA_S3_REGION: 'ap-south-1',
    MEDIA_S3_ENDPOINT: minio.endpoint,
    MEDIA_S3_ACCESS_KEY_ID: minio.accessKeyId,
    MEDIA_S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
  };
  if (mediaDb !== null) {
    const s3 = new S3Client({
      endpoint: minio.endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    });
    try {
      await s3.send(new CreateBucketCommand({ Bucket: 'kalakar-test-quarantine' }));
      await s3.send(new CreateBucketCommand({ Bucket: 'kalakar-test-media' }));
      await s3.send(new CreateBucketCommand({ Bucket: 'kalakar-test-agreements' }));
      await s3.send(
        new PutBucketVersioningCommand({
          Bucket: 'kalakar-test-media',
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      );
    } finally {
      s3.destroy();
    }
  }
  const folder = await mkdtemp(join(tmpdir(), 'klk-admin-test-'));
  const courierSecret = randomBytes(32).toString('base64');
  const pg = database.connection('kalakar_identity', 'kalakar_identity_app');
  const config: HostConfig = {
    http: { host: '127.0.0.1', port },
    database: (name, role) => database.connection(name, name + '_' + role),
    archive: {
      bucket: 'kalakar-archive',
      region: 'ap-south-1',
      endpoint: minio.endpoint,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    },
    createArchiveBucket: true,
    env: {
      KALAKAR_ENV: 'test',
      // The journey's buyer site (Google's stand-in returns there; decision 0091).
      BUYER_SITE_ORIGIN: 'http://127.0.0.1:4320',
      KLK_PG_HOST: pg.host,
      KLK_PG_PORT: String(pg.port),
      KLK_PG_TRUST: 'true',
      VAULT_KEYS: 'local',
      VAULT_LOCAL_MASTER_KEY: randomBytes(32).toString('base64'),
      IDENTITY_JWT_PRIVATE_KEY: generateKeyPairSync('ed25519')
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
      IDENTITY_SECRETS: 'local',
      IDENTITY_LOCAL_SECRETS_KEY: randomBytes(32).toString('base64'),
      IDENTITY_LOCAL_SECRETS_DIR: folder,
      // The labelled sample courier's signed calls (2.04).
      COURIER_SAMPLE_SECRET: courierSecret,
      // The stand-in pincode master, so a checkout can be promised (decision 0096).
      LOGISTICS_SERVICEABILITY: 'stand-in',
      // Field intake with no signal (1.76): a test key, made for this host.
      ARTISAN_FIELD_KEY: generateKeyPairSync('ec', { namedCurve: 'P-256' })
        .privateKey.export({ format: 'der', type: 'pkcs8' })
        .toString('base64'),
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
      HUB_SEED: JSON.stringify([
        { code: 'TEST_HUB', name: 'Synthetic hub', city: 'Synthetic city', pincode: '560001' },
      ]),
      ...(mediaDb === null
        ? {}
        : {
            ...storage,
            MEDIA_MONGODB_URI: mediaDb.appUri('DM-15', 'kalakar_media'),
            CATALOGUE_MONGODB_URI: mediaDb.appUri('DM-10', 'kalakar_catalogue'),
            NOTIFICATION_MONGODB_URI: mediaDb.appUri('DM-16', 'kalakar_notification'),
            // Search's own database has no data-model user yet (decision 0068): the test root.
            SEARCH_MONGODB_URI: mediaDb.rootUri,
            MEDIA_QUARANTINE_BUCKET: 'kalakar-test-quarantine',
            MEDIA_BUCKET: 'kalakar-test-media',
            // Signed agreements' scans, in a bucket of their own (decision 0044).
            ARTISAN_AGREEMENT_BUCKET: 'kalakar-test-agreements',
            ARTISAN_S3_REGION: 'ap-south-1',
            ARTISAN_S3_ENDPOINT: minio.endpoint,
            ARTISAN_S3_ACCESS_KEY_ID: minio.accessKeyId,
            ARTISAN_S3_SECRET_ACCESS_KEY: minio.secretAccessKey,
          }),
    },
  };
  // Only the business day of the disposable ledger advances. Identity and TOTP stay in sync.
  let offset = 0;
  const modules = MODULES.map((m): typeof m =>
    m.folder === 'services/ledger'
      ? {
          ...m,
          start: (context) =>
            m.start({ ...context, testBusinessTime: () => new Date(Date.now() + offset) }),
        }
      : m,
  );
  const host = new Host({ config, modules, log: () => undefined });
  await host.seed();
  await host.load();
  const app = await NestFactory.create(
    HttpModule.with({ gateway: host.gateway(), health: () => host.health() }),
    HTTP_OPTIONS,
  );
  app.use(securityHeaders);
  app.useLogger(false);
  await app.listen(port, '127.0.0.1');

  return {
    database,
    host,
    reachPayoutDay: () => {
      offset = 7 * 86400000;
    },
    origin: await app.getUrl(),
    courierSecret,
    firstAdmin: (credentials: Parameters<typeof firstAdmin>[2]) =>
      firstAdmin(config.env, host.contracts(), credentials),
    async close() {
      await app.close();
      await host.stop();
      await Promise.all([database.stop(), minio.stop(), mediaDb?.stop()]);
      await rm(folder, { recursive: true, force: true });
    },
  };
}

export function syntheticPassword(): string {
  return 'Synthetic ' + randomBytes(16).toString('hex');
}

export function secretOf(uri: string): string {
  const secret = new URL(uri).searchParams.get('secret');
  if (secret === null) throw new Error('Missing test authenticator key');
  return secret;
}

export function authenticator(secret: string): () => Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = (secret.match(/[A-Z2-7]/g) ?? [])
    .map((character) => alphabet.indexOf(character).toString(2).padStart(5, '0'))
    .join('');
  const bytes = Buffer.from((bits.match(/.{8}/g) ?? []).map((eight) => parseInt(eight, 2)));
  let used = -1;
  return async () => {
    const step = () => Math.floor(Date.now() / 30_000);
    while (used >= step() + 1) await new Promise((done) => setTimeout(done, 200));
    used = Math.max(used + 1, step());
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(used));
    const mac = createHmac('sha1', bytes).update(counter).digest();
    const offset = (mac.at(-1) ?? 0) & 15;
    return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
  };
}
