import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { startMinio, startMongo, startPostgres, type TestPostgres } from '../../src/index.js';

describe('startPostgres', () => {
  let server: TestPostgres;
  beforeAll(async () => {
    server = await startPostgres('all');
  }, 180_000);
  afterAll(async () => {
    await server.stop();
  });

  it("creates plan §B4.7's nineteen databases, with the collation the suites need", async () => {
    const rows = await server.asSuperuser(
      'postgres',
      `SELECT datname, datcollate, datctype, pg_encoding_to_char(encoding) AS encoding
         FROM pg_database WHERE datname LIKE 'kalakar\\_%' ORDER BY 1`,
    );
    expect(rows.map((r) => r['datname'])).toEqual(
      [
        ...['artisan', 'audit', 'availability', 'corporate'],
        ...['commission', 'corporate', 'order', 'payout', 'pricing', 'promise'].map(
          (e) => `eng_${e}`,
        ),
        ...['hub', 'identity', 'ledger', 'logistics', 'order', 'payment', 'piece', 'provenance'],
        'vault',
      ].map((name) => `kalakar_${name}`),
    );
    for (const row of rows) {
      expect(row).toMatchObject({ datcollate: 'C', datctype: 'C', encoding: 'UTF8' });
    }
  });

  it('runs PostgreSQL 16.16 (decision 0011)', async () => {
    const [row] = await server.asSuperuser('postgres', 'SHOW server_version');
    expect(row?.['server_version']).toMatch(/^16\.16/);
  });
});

describe('startMinio', () => {
  it('starts and refuses an unauthenticated request', async () => {
    const minio = await startMinio();
    try {
      expect((await fetch(minio.endpoint)).status).toBe(403);
    } finally {
      await minio.stop();
    }
  }, 180_000);
});

describe('startMongo', () => {
  it('starts a replica set with the schemas applied', async () => {
    const mongo = await startMongo(['DM-10', 'DM-15', 'DM-16']);
    try {
      expect(mongo.appUri('DM-10', 'kalakar_catalogue')).toContain('kalakar_catalogue_app:');
    } finally {
      await mongo.stop();
    }
  }, 300_000);
});
