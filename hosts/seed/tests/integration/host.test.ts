import 'reflect-metadata';
import { Telemetry } from '@kalakar/observability';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  RECOVERY_REPORT,
  PROVENANCE_SAMPLE,
  type Bff,
  type KalakarModule,
} from '@kalakar/contracts';
import { PROVENANCE } from '@kalakar/svc-provenance';
import { createPool, sqlState, transaction, type Pool } from '@kalakar/db';
import { buildEnvelope, parseEnvelope, type Envelope } from '@kalakar/events';
import { archiveKey, consumer, formOf, istDay, postgresSource, writeOutbox } from '@kalakar/outbox';
import {
  mint,
  startMinio,
  startPostgres,
  testContext,
  type TestMinio,
  type TestPostgres,
} from '@kalakar/testing';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import type { App } from 'supertest/types.js';
import { readHorizons } from '../../src/horizon.js';
import { DATABASES, Host, HttpModule, type HostConfig } from '../../src/index.js';
import { monthText } from '../../src/ist.js';
import { MONTH_FUNCTIONS, ensureMonths } from '../../src/partitions.js';

const TOPIC = 'kalakar.supply.piece.v1';
const BUCKET = 'kalakar-archive';

let server: TestPostgres;
let minio: TestMinio;
let config: HostConfig;
let s3: S3Client;
const logged: { level: string; event: string; fields: Record<string, unknown> }[] = [];

beforeAll(async () => {
  [server, minio] = await Promise.all([startPostgres('all'), startMinio()]);
  const credentials = { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey };
  const s3Config = { region: 'ap-south-1', endpoint: minio.endpoint, credentials };
  config = {
    http: { host: '127.0.0.1', port: 0 },
    database: (name, role) => server.connection(name, `${name}_${role}`),
    archive: { bucket: BUCKET, ...s3Config },
    createArchiveBucket: true,
    env: { KALAKAR_ENV: 'test' },
  };
  s3 = new S3Client({ ...s3Config, forcePathStyle: true });
  await server.asSuperuser(
    'kalakar_identity',
    `CREATE TABLE app.synthetic_effect (event_id uuid PRIMARY KEY);
     GRANT SELECT, INSERT ON app.synthetic_effect TO kalakar_identity_app`,
  );
}, 240_000);

afterAll(async () => {
  s3.destroy();
  await Promise.all([server.stop(), minio.stop()]);
});

const newHost = (modules: readonly KalakarModule[] = [], now?: () => Date) =>
  new Host({
    config,
    modules,
    log: (level, event, fields = {}) => logged.push({ level, event, fields }),
    ...(now === undefined ? {} : { now }),
  });
const events = (event: string) => logged.filter((l) => l.event === event);

// Two synthetic modules: a producer on DM-06's database, a consumer on DM-02's.
function producer(): { module: KalakarModule; pool: () => Pool } {
  let pool: Pool | undefined;
  return {
    pool: () => {
      if (pool === undefined) throw new Error('not started');
      return pool;
    },
    module: {
      folder: 'services/synthetic-producer',
      start: () => {
        const own = createPool(config.database('kalakar_piece', 'app'));
        pool = own;
        return Promise.resolve({
          outboxes: [
            postgresSource({ service: 'piece', pool: own, form: formOf('kalakar_piece') }),
          ],
          health: [
            {
              name: 'piece',
              check: async () => {
                await own.query('SELECT 1');
              },
            },
          ],
          stop: () => own.end(),
        });
      },
    },
  };
}

const handled: string[] = [];
const subscriber: KalakarModule = {
  folder: 'services/synthetic-consumer',
  start: () => {
    const pool = createPool(config.database('kalakar_identity', 'app'));
    const bff: Bff = {
      name: 'synthetic',
      isPublic: (_method, path) => path === '/open',
      handle: () => Promise.resolve({ status: 200, body: { ok: true } }),
    };
    return Promise.resolve({
      consumers: [
        consumer({
          group: 'identity.synthetic',
          topic: TOPIC,
          eventTypes: ['PieceCreated'],
          pool,
          form: formOf('kalakar_identity'),
          isolation: 'READ COMMITTED',
          effect: async (tx, envelope) => {
            handled.push(envelope.event_id);
            await tx.query('INSERT INTO app.synthetic_effect VALUES ($1)', [envelope.event_id]);
          },
        }),
      ],
      bffs: [bff],
      stop: () => pool.end(),
    });
  },
};

describe('exit test 0.69: outbox, relay, consumer, archive, redelivery refused', () => {
  it('carries one event end to end through the running host', async () => {
    const source = producer();
    const host = newHost([source.module, subscriber]);
    await host.load();
    host.run();
    try {
      const draft = buildEnvelope({
        topic: TOPIC,
        eventType: 'PieceCreated',
        eventVersion: 1,
        aggregateType: 'piece',
        aggregateId: mint('piece').displayId,
        payload: { note: 'synthetic' },
        context: testContext(),
      });
      await transaction(source.pool(), { isolation: 'READ COMMITTED' }, (tx) =>
        writeOutbox(tx, 'standard', TOPIC, draft),
      );

      // 1. The relay finds it, delivers it, archives it and marks it sent.
      const published = await sent(draft.event_id);
      expect(handled).toEqual([draft.event_id]);
      expect(await effects()).toEqual([draft.event_id]);

      // 2. The archive holds exactly what the outbox published.
      expect(await archivedCopies(published)).toEqual([published]);

      // 3. Delivered again, as after a crash before it was marked: processed_event refuses it,
      //    the effect does not run, and the archive still has one line.
      await server.asSuperuser(
        'kalakar_piece',
        "UPDATE app.outbox SET status = 'unsent', sent_at = NULL WHERE event_id = $1",
        [draft.event_id],
      );
      await sent(draft.event_id);
      expect(handled).toEqual([draft.event_id]);
      expect(await effects()).toEqual([draft.event_id]);
      expect(await archivedCopies(published)).toHaveLength(1);
      const dedup = await server.asSuperuser(
        'kalakar_identity',
        'SELECT consumer_group FROM app.processed_event WHERE event_id = $1',
        [draft.event_id],
      );
      expect(dedup).toEqual([{ consumer_group: 'identity.synthetic' }]);
    } finally {
      await host.stop();
    }
    expect(events('relay.sweep_failed')).toEqual([]);
    expect(events('job.failed')).toEqual([]);
  }, 60_000);

  async function sent(eventId: string): Promise<Envelope> {
    for (let i = 0; i < 100; i += 1) {
      const [row] = await server.asSuperuser(
        'kalakar_piece',
        "SELECT envelope FROM app.outbox WHERE event_id = $1 AND status = 'sent'",
        [eventId],
      );
      if (row !== undefined) return parseEnvelope(row['envelope']);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('not sent in ten seconds');
  }

  async function effects(): Promise<unknown[]> {
    const rows = await server.asSuperuser(
      'kalakar_identity',
      'SELECT event_id FROM app.synthetic_effect',
    );
    return rows.map((r) => r['event_id']);
  }

  async function archivedCopies(envelope: Envelope): Promise<Envelope[]> {
    const key = archiveKey(TOPIC, istDay(envelope.recorded_at));
    const object = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: key }));
    const text = (await object.Body?.transformToString()) ?? '';
    return text
      .trimEnd()
      .split('\n')
      .map((line) => parseEnvelope(JSON.parse(line)))
      .filter((e) => e.event_id === envelope.event_id);
  }
});

describe('HTTP', () => {
  it('serves health and the gateway, and reports what is not working', async () => {
    const source = producer();
    const host = newHost([source.module, subscriber]);
    await host.load();
    const module = await Test.createTestingModule({
      imports: [HttpModule.with({ gateway: host.gateway(), health: () => host.health() })],
    }).compile();
    const app = module.createNestApplication<INestApplication<App>>();
    const reports: string[] = [];
    const telemetry = new Telemetry((line) => reports.push(line));
    app.use(telemetry.http);
    await app.init();
    const http = supertest(app.getHttpServer());
    try {
      expect((await http.get('/health/live')).status).toBe(200);
      // Loaded but not run: nothing has swept yet.
      expect((await http.get('/health/ready')).status).toBe(503);
      await host.runJob('outbox-relay');
      const ready = await http.get('/health/ready');
      expect([ready.status, ready.body]).toEqual([
        200,
        { status: 'ok', checks: { archive: 'ok', relay: 'ok', piece: 'ok' } },
      ]);
      expect((await http.get('/api/synthetic/open')).status).toBe(200);
      expect((await http.get('/api/synthetic/closed')).status).toBe(401);
      expect((await http.get('/')).status).toBe(404);
      telemetry.report();
      expect(reports.map((line) => JSON.parse(line) as unknown)).toMatchObject([
        { event: 'http.failed', status: 503 },
        { event: 'host.metrics', active: 0, http2xx: 3, http4xx: 2, http5xx: 1 },
        { event: 'host.issue', group: 'error/http.failed', count: 1 },
      ]);
    } finally {
      await app.close();
      await host.stop();
    }
  }, 60_000);
});

describe('month partitions (plan §B9)', () => {
  const checked = () => events('partitions.checked').map((l) => l.fields);

  it('covers the twelve databases that have a month function (plan §B9, decision 0016)', async () => {
    const found: string[] = [];
    for (const database of DATABASES) {
      const rows = await server.asSuperuser(
        database,
        `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'app' AND p.proname ~ '^add_([a-z_]+_)?month$'`,
      );
      found.push(...rows.map((r) => `${database}.${String(r['proname'])}`));
    }
    expect(found).toHaveLength(12);
    expect(found.sort()).toEqual(
      MONTH_FUNCTIONS.map((m) => `${m.database}.${m.functionName}`).sort(),
    );
  });

  it('finds nothing to add while every table reaches December 2027', async () => {
    const host = newHost([], () => new Date('2026-12-25T00:00:00Z'));
    await host.load();
    logged.length = 0;
    expect(await host.runJob('month-partitions')).toBe(true);
    await host.stop();
    expect(checked()).toEqual(
      MONTH_FUNCTIONS.map(({ database, functionName }) => ({
        database,
        function: functionName,
        added: [],
        lastMonth: '2027-12',
      })),
    );
  }, 60_000);

  it('does nothing on a day that is not due', async () => {
    const host = newHost([], () => new Date('2026-12-10T00:00:00Z'));
    await host.load();
    logged.length = 0;
    expect(await host.runJob('month-partitions')).toBe(true);
    await host.stop();
    expect(checked()).toEqual([]);
  });

  it('cannot be run by an app role', async () => {
    const [spec] = MONTH_FUNCTIONS;
    if (spec === undefined) throw new Error('fixture');
    const pool = createPool(config.database(spec.database, 'app'));
    const horizons = await readHorizons(spec.database, pool);
    const last = horizons.find(({ table }) => table === spec.table)?.lastMonth ?? 0;
    const error: unknown = await ensureMonths(pool, spec, last + 1).catch((e: unknown) => e);
    await pool.end();
    expect(sqlState(error)).toBe('42501');
  });

  it('raises a database that fails and still does the others', async () => {
    const lines: { level: string; event: string; fields: Record<string, unknown> }[] = [];
    const host = new Host({
      config: {
        ...config,
        database: (name, role) =>
          config.database(name === 'kalakar_vault' ? 'kalakar_missing' : name, role),
      },
      modules: [],
      log: (level, event, fields = {}) => lines.push({ level, event, fields }),
      now: () => new Date('2026-12-25T00:00:00Z'),
    });
    await host.load();
    expect(await host.runJob('month-partitions')).toBe(false);
    await host.stop();
    const failed = lines.filter((l) => l.event === 'partitions.failed');
    expect(failed.map((l) => [l.level, l.fields['function']])).toEqual([
      ['alarm', 'add_detokenisation_log_month'],
    ]);
    expect(lines.filter((l) => l.event === 'partitions.checked')).toHaveLength(
      MONTH_FUNCTIONS.length - 1,
    );
  }, 60_000);
});

describe('the partition horizon', () => {
  it('sees every month-partitioned table of all nineteen databases, to December 2027', async () => {
    const found: string[] = [];
    for (const database of DATABASES) {
      const pool = createPool(config.database(database, 'app'));
      for (const { table, lastMonth } of await readHorizons(database, pool)) {
        found.push(`${database}.${table} ${monthText(lastMonth ?? 0)}`);
      }
      await pool.end();
    }
    // processed_event everywhere but ENG-04, which has none but keeps its computations by month
    // (DM-18), and the month functions' tables.
    const expected = [
      ...DATABASES.filter((d) => d !== 'kalakar_eng_promise').map((d) => `${d}.processed_event`),
      'kalakar_eng_promise.promise_computation_piece',
      ...MONTH_FUNCTIONS.map(({ database, table }) => `${database}.${table}`),
    ].map((table) => `${table} 2027-12`);
    expect(found.sort()).toEqual([...new Set(expected)].sort());
  }, 60_000);

  it('alarms from 1 September 2027, naming the tables, and not before', async () => {
    let now = new Date('2027-08-31T18:29:00Z');
    const host = newHost([], () => now);
    await host.load();
    logged.length = 0;
    await host.runJob('partition-horizon');
    expect(events('partitions.short')).toEqual([]);
    expect(events('partitions.long_enough')).toHaveLength(1);
    now = new Date('2027-08-31T18:30:00Z');
    await host.runJob('partition-horizon');
    await host.stop();
    const [alarm] = events('partitions.short');
    expect(alarm?.level).toBe('alarm');
    expect(alarm?.fields['tables']).toContain('kalakar_order.processed_event ends 2027-12');
  }, 60_000);
});

it('reports the scheduled scan, gaps and the latest daily sample with application grants', async () => {
  const pg = server.connection('kalakar_provenance', 'kalakar_provenance_app');
  let denied = true;
  let unavailable = false;
  const at = new Date('2027-08-31T18:30:00Z');
  const caller = {
    actor: mint('user').displayId,
    correlationId: 'sample',
    sessionId: mint('user').id,
    onBehalfOf: null,
  };
  const host = new Host({
    now: () => at,
    log: () => undefined,
    config: {
      ...config,
      database: (name, role) => {
        if (unavailable && name === 'kalakar_payment') throw new Error('unavailable');
        return config.database(name, role);
      },
      env: {
        KALAKAR_ENV: 'test',
        KLK_PG_HOST: pg.host,
        KLK_PG_PORT: String(pg.port),
        KLK_PG_TRUST: 'true',
      },
    },
    modules: [
      PROVENANCE,
      {
        folder: 'services/sample',
        start: ({ provide }) => {
          provide(ACCESS, {
            evaluate: ({ permission }) => {
              expect(permission).toBe('system.audit.view');
              return Promise.resolve(
                denied
                  ? { kind: 'deny', reason: 'ACCESS.NOT_HELD' }
                  : {
                      kind: 'permit',
                      authority: {
                        context: {
                          actor: caller.actor,
                          correlationId: caller.correlationId,
                          isSynthetic: true,
                        },
                        permissionUsed: permission,
                        granted: { via: 'direct_grant' },
                        elevation: { kind: 'none' },
                      },
                    },
              );
            },
          });
          return Promise.resolve({});
        },
      },
    ],
  });
  try {
    await host.load();
    const read = () => host.contracts().resolve(RECOVERY_REPORT).read(caller);
    const sample = () => host.contracts().resolve(PROVENANCE_SAMPLE).read(caller);
    await expect(read()).rejects.toThrow('deny');
    await expect(sample()).rejects.toThrow('deny');
    denied = false;
    expect(await read()).toMatchObject({
      at: at.toISOString(),
      scan: null,
      evidence: { state: 'absent' },
    });
    expect(await sample()).toBeNull();
    await server.asSuperuser(
      'kalakar_provenance',
      `
 INSERT INTO app.chain_verification_run(verification_run_id,run_kind,scope_description,
 chains_walked,events_walked,breaks_found,first_break_piece_id,first_break_chain_seq,snapshot_label,started_at,completed_at)
 SELECT gen_random_uuid(),CASE WHEN n=3 THEN 'full_quarterly' ELSE 'sampled_daily' END,'sample',2,3,
 CASE WHEN n=2 THEN 1 ELSE 0 END,CASE WHEN n=2 THEN gen_random_uuid() END,CASE WHEN n=2 THEN 1 END,
 CASE WHEN n=3 THEN 'synthetic' END,'2026-12-01 00:00Z','2026-12-01 00:00Z'::timestamptz+n*interval '1 hour'
 FROM generate_series(1,3) n`,
    );
    expect(await sample()).toEqual({ completedAt: new Date('2026-12-01T02:00Z'), breaks: 1 });
    expect(await host.runJob('partition-horizon')).toBe(true);
    const scan = (await read()).scan;
    expect(scan?.checkedAt).toBe(at.toISOString());
    expect(scan?.unavailable).toEqual([]);
    expect(new Set(scan?.tables.map((t) => t.database))).toEqual(new Set(DATABASES));
    expect(scan?.tables).toContainEqual({
      database: 'kalakar_payment',
      table: 'gateway_event',
      lastMonth: '2027-12',
      short: true,
    });
    unavailable = true;
    expect(await host.runJob('partition-horizon')).toBe(false);
    const partial = (await read()).scan;
    expect(partial?.unavailable).toEqual(['kalakar_payment']);
    expect(partial?.tables.some((t) => t.database === 'kalakar_payment')).toBe(false);
    expect(partial?.tables.some((t) => t.database === 'kalakar_eng_commission')).toBe(true);
  } finally {
    await host.stop();
  }
}, 60000);

// Last: it extends the partitions the tests above read.
describe('month functions', () => {
  it('each run as its migrator, add every missing month, and are harmless twice', async () => {
    const host = newHost([], () => new Date('2028-01-25T00:00:00Z')); // three months behind
    await host.load();
    logged.length = 0;
    expect(await host.runJob('month-partitions')).toBe(true);
    expect(events('partitions.checked').map((l) => l.fields)).toEqual(
      MONTH_FUNCTIONS.map(({ database, functionName }) => ({
        database,
        function: functionName,
        added: ['2028-01', '2028-02', '2028-03'],
        lastMonth: '2028-03',
      })),
    );
    logged.length = 0;
    expect(await host.runJob('month-partitions')).toBe(true);
    expect(events('partitions.checked').map((l) => l.fields['added'])).toEqual(
      MONTH_FUNCTIONS.map(() => []),
    );
    await host.stop();
    for (const { database, table } of MONTH_FUNCTIONS) {
      const owners = await server.asSuperuser(
        database,
        `SELECT DISTINCT pg_get_userbyid(c.relowner) AS owner FROM pg_inherits i
           JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = ('app.' || $1)::regclass`,
        [table],
      );
      expect(owners).toEqual([{ owner: `${database}_owner` }]);
    }
  }, 60_000);
});
