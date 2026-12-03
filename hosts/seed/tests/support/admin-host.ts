import 'reflect-metadata';
import { createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Host, HttpModule, MODULES, type HostConfig } from '@kalakar/host-seed';
import { firstAdmin } from '@kalakar/svc-identity';
import { startMinio, startPostgres } from '@kalakar/testing';
import { NestFactory } from '@nestjs/core';

export async function startAdminHost(port = 0) {
  const database = await startPostgres(['DM-01', 'DM-02', 'DM-05', 'DM-17']);
  const minio = await startMinio();
  const folder = await mkdtemp(join(tmpdir(), 'klk-admin-test-'));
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
    },
  };
  const host = new Host({ config, modules: MODULES, log: () => undefined });
  await host.seed();
  await host.load();
  const app = await NestFactory.create(
    HttpModule.with({ gateway: host.gateway(), health: () => host.health() }),
  );
  app.useLogger(false);
  await app.listen(port, '127.0.0.1');

  return {
    database,
    host,
    origin: await app.getUrl(),
    firstAdmin: (credentials: Parameters<typeof firstAdmin>[2]) =>
      firstAdmin(config.env, host.contracts(), credentials),
    async close() {
      await app.close();
      await host.stop();
      await Promise.all([database.stop(), minio.stop()]);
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
