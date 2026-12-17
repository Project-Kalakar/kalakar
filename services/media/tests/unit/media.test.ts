import { describe, expect, it } from '@jest/globals';
import { ContractRegistry, MEDIA_DESK, type RunningModule } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { MEDIA } from '../../src/index.js';
import { library } from '../../src/infrastructure/library.js';
import { quarantine } from '../../src/infrastructure/quarantine.js';

const start = (env: Record<string, string>, contracts = new ContractRegistry()) =>
  MEDIA.start({
    env,
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
const health = ({ health: checks = [] }: RunningModule) =>
  checks.map(({ name, off }) => [name, off]);

describe('a host with Media', () => {
  const env = {
    MEDIA_MONGODB_URI: 'mongodb://localhost:1/',
    MEDIA_QUARANTINE_BUCKET: 'synthetic-bucket',
    MEDIA_BUCKET: 'synthetic-media', // required since 1.32
    MEDIA_S3_REGION: 'ap-south-1',
  };

  it('takes a storage address and key of its own in development only', async () => {
    const own = {
      MEDIA_S3_ENDPOINT: 'http://localhost:1',
      MEDIA_S3_ACCESS_KEY_ID: 'synthetic',
      MEDIA_S3_SECRET_ACCESS_KEY: 'synthetic',
    };
    for (const KALAKAR_ENV of ['', 'production', 'Development']) {
      await expect(start({ ...env, ...own, KALAKAR_ENV })).rejects.toMatchObject({
        code: 'MEDIA.STORAGE_ENDPOINT_REFUSED',
      });
    }
  });

  it('takes an address for browser links in development only, beside one of its own (decision 0095)', async () => {
    const own = {
      MEDIA_S3_ENDPOINT: 'http://localhost:1',
      MEDIA_S3_ACCESS_KEY_ID: 'synthetic',
      MEDIA_S3_SECRET_ACCESS_KEY: 'synthetic',
    };
    const link = { MEDIA_S3_LINK_ENDPOINT: 'http://127.0.0.1:2' };
    await expect(start({ ...env, ...link, KALAKAR_ENV: 'development' })).rejects.toMatchObject({
      code: 'MEDIA.STORAGE_ENDPOINT_REFUSED',
    });
    for (const KALAKAR_ENV of ['', 'production']) {
      await expect(start({ ...env, ...own, ...link, KALAKAR_ENV })).rejects.toMatchObject({
        code: 'MEDIA.STORAGE_ENDPOINT_REFUSED',
      });
    }
  });

  it('signs browser links with the link address, and only those', async () => {
    const credentials = { accessKeyId: 'synthetic', secretAccessKey: 'synthetic' };
    const inside = {
      region: 'ap-south-1',
      endpoint: 'http://minio:9000',
      forcePathStyle: true,
      credentials,
    };
    const outside = { ...inside, endpoint: 'http://127.0.0.1:9000' };
    const upload = {
      assetId: 'synthetic-asset',
      bytes: 10,
      contentType: 'image/jpeg',
      openedAt: new Date(),
      lifetimeSeconds: 60,
    };
    const signed = quarantine('synthetic-bucket', inside, outside);
    const shown = library('synthetic-media', inside, outside);
    const plain = quarantine('synthetic-bucket', inside);
    try {
      expect(new URL(await signed.sign(upload)).host).toBe('127.0.0.1:9000');
      expect(new URL(await shown.signGet('master/synthetic', 60)).host).toBe('127.0.0.1:9000');
      expect(new URL(await plain.sign(upload)).host).toBe('minio:9000');
    } finally {
      signed.close();
      shown.close();
      plain.close();
    }
  });

  it('needs its bucket and region', async () => {
    for (const missing of ['MEDIA_QUARANTINE_BUCKET', 'MEDIA_S3_REGION']) {
      await expect(start({ ...env, [missing]: ' ' })).rejects.toMatchObject({
        code: 'MEDIA.STORAGE_NOT_CONFIGURED',
      });
    }
  });

  it('waits in production for a real CDN before it starts (decision 0040)', async () => {
    await expect(start({ ...env, KALAKAR_ENV: 'production' })).rejects.toMatchObject({
      code: 'MEDIA.CDN_NOT_CONFIGURED',
    });
  });

  it('needs a media bucket of its own, apart from the quarantine (DM-15 §07)', async () => {
    await expect(start({ ...env, MEDIA_BUCKET: ' ' })).rejects.toMatchObject({
      code: 'MEDIA.STORAGE_NOT_CONFIGURED',
    });
    await expect(
      start({ ...env, MEDIA_BUCKET: env.MEDIA_QUARANTINE_BUCKET }),
    ).rejects.toMatchObject({
      code: 'MEDIA.QUARANTINE_NOT_SEPARATE',
    });
  });
});

describe('a host without Media', () => {
  it('says so in its health, and refuses every Media command', async () => {
    const contracts = new ContractRegistry();
    const running = await start({ KALAKAR_ENV: 'development' }, contracts);
    expect(health(running)).toEqual([['media', true]]);
    await expect(
      contracts.resolve(MEDIA_DESK).confirmUpload(
        {
          actor: mint('user').displayId,
          onBehalfOf: null,
          sessionId: mint('user').id,
          correlationId: mint('req').displayId,
        },
        mint('asset').id,
      ),
    ).rejects.toMatchObject({ code: 'MEDIA.NOT_CONFIGURED' });
  });

  it('is refused in production, unless it is turned off on purpose', async () => {
    await expect(start({})).rejects.toMatchObject({ code: 'MEDIA.NOT_CONFIGURED' });
    await expect(start({ KALAKAR_ENV: 'production', MEDIA_OFF: 'no' })).rejects.toMatchObject({
      code: 'MEDIA.NOT_CONFIGURED',
    });
    expect(health(await start({ MEDIA_OFF: 'true' }))).toEqual([['media', true]]);
  });
});
