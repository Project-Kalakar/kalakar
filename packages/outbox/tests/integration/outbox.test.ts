import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createPool, transaction, type Pool, type Tx } from '@kalakar/db';
import { buildEnvelope, parseEnvelope, type Envelope, type Topic } from '@kalakar/events';
import {
  mint,
  startMinio,
  startPostgres,
  testContext,
  type TestMinio,
  type TestPostgres,
} from '@kalakar/testing';
import {
  EARLY_FORM_DATABASES,
  Relay,
  archiveKey,
  consumer,
  formOf,
  istDay,
  postgresSource,
  s3Archive,
  writeOutbox,
  type Consumer,
  type EventArchive,
  type S3Archive,
  type RelayOptions,
} from '../../src/index.js';

const BUCKET = 'kalakar-test-archive';
const TOPIC: Topic = 'kalakar.supply.piece.v1';
const PIECE = 'kalakar_piece';
const IDENTITY = 'kalakar_identity';

let server: TestPostgres;
let minio: TestMinio;
let s3: S3Client;
let archive: S3Archive;
const pools = new Map<string, Pool>();

const pool = (database: string): Pool => {
  const found =
    pools.get(database) ??
    createPool({ ...server.connection(database, `${database}_app`), max: 3 });
  pools.set(database, found);
  return found;
};

beforeAll(async () => {
  [server, minio] = await Promise.all([startPostgres('all'), startMinio()]);
  const credentials = { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey };
  const config = { region: 'ap-south-1', endpoint: minio.endpoint, credentials };
  s3 = new S3Client({ ...config, forcePathStyle: true });
  archive = s3Archive({ bucket: BUCKET, ...config });
  await expect(archive.check()).rejects.toThrow();
  await archive.createBucketIfMissing();
  await archive.createBucketIfMissing();
  await archive.check();
  // A synthetic effect table beside each consumer's shipped schema, for the tests only.
  for (const database of [PIECE, IDENTITY]) {
    await server.asSuperuser(
      database,
      `CREATE TABLE app.synthetic_effect (n bigint GENERATED ALWAYS AS IDENTITY, event_id uuid, aggregate_id text);
       GRANT SELECT, INSERT ON app.synthetic_effect TO ${database}_app`,
    );
  }
}, 240_000);

afterAll(async () => {
  await Promise.all([...pools.values()].map((p) => p.end()));
  s3.destroy();
  archive.close();
  await Promise.all([server.stop(), minio.stop()]);
});

beforeEach(async () => {
  await server.asSuperuser(PIECE, 'DELETE FROM app.outbox; TRUNCATE app.synthetic_effect');
  await server.asSuperuser(IDENTITY, 'DELETE FROM app.outbox; TRUNCATE app.synthetic_effect');
});

const draft = (aggregateId: string = mint('piece').displayId, eventType = 'PieceCreated') =>
  buildEnvelope({
    topic: TOPIC,
    eventType,
    eventVersion: 1,
    aggregateType: 'piece',
    aggregateId,
    payload: { note: 'synthetic' },
    context: testContext(),
  });
const publish = async (d = draft()) => {
  await transaction(pool(PIECE), { isolation: 'READ COMMITTED' }, (tx) =>
    writeOutbox(tx, 'standard', TOPIC, d),
  );
  return d;
};
const record = (tx: Tx, e: Envelope) =>
  tx
    .query('INSERT INTO app.synthetic_effect (event_id, aggregate_id) VALUES ($1, $2)', [
      e.event_id,
      e.aggregate_id,
    ])
    .then(() => undefined);
const recording = (database: string, group: string, effect = record): Consumer =>
  consumer({
    group,
    topic: TOPIC,
    eventTypes: ['PieceCreated', 'PieceListed'],
    pool: pool(database),
    form: formOf(database),
    isolation: 'READ COMMITTED',
    effect,
  });
const source = () => postgresSource({ service: 'piece', pool: pool(PIECE), form: formOf(PIECE) });
const relay = (over: Partial<RelayOptions> = {}) =>
  new Relay({ sources: [source()], consumers: [], archive, ...over });
const effects = async (database: string) =>
  (await server.asSuperuser(database, 'SELECT event_id FROM app.synthetic_effect ORDER BY n')).map(
    (r) => r['event_id'],
  );
const outbox = (sql = '') =>
  server.asSuperuser(
    PIECE,
    `SELECT event_id, status, attempt_count, last_error, sent_at, envelope FROM app.outbox ORDER BY outbox_id ${sql}`,
  );
const archived = async (topic: string, day: string): Promise<Envelope[]> => {
  const found = await s3.send(
    new GetObjectCommand({ Bucket: BUCKET, Key: archiveKey(topic, day) }),
  );
  const body = (await found.Body?.transformToString()) ?? '';
  expect(body.endsWith('\n')).toBe(true);
  return body
    .trimEnd()
    .split('\n')
    .map((line) => parseEnvelope(JSON.parse(line)));
};

describe('the two forms', () => {
  it('match every shipped outbox and processed_event', async () => {
    const databases = await server.asSuperuser(
      'postgres',
      "SELECT datname FROM pg_database WHERE datname LIKE 'kalakar\\_%'",
    );
    for (const { datname } of databases as { datname: string }[]) {
      const early = EARLY_FORM_DATABASES.includes(datname);
      const columns = async (table: string) =>
        (
          await server.asSuperuser(
            datname,
            `SELECT column_name FROM information_schema.columns
              WHERE table_schema = 'app' AND table_name = $1`,
            [table],
          )
        ).map((r) => r['column_name']);
      const outboxColumns = await columns('outbox');
      const dedupColumns = await columns('processed_event');
      if (datname === 'kalakar_audit') expect(outboxColumns).toEqual([]);
      else expect([datname, outboxColumns.includes('event_version')]).toEqual([datname, !early]);
      // ENG-04 consumes nothing and has no dedup table.
      if (datname === 'kalakar_eng_promise') expect(dedupColumns).toEqual([]);
      else expect([datname, dedupColumns.includes('source_topic')]).toEqual([datname, early]);
    }
  });

  it('let every service and engine write AuditRecorded to its own outbox, as its app role', async () => {
    const databases = await server.asSuperuser(
      'postgres',
      "SELECT datname FROM pg_database WHERE datname LIKE 'kalakar\\_%' AND datname <> 'kalakar_audit'",
    );
    for (const { datname } of databases as { datname: string }[]) {
      const audit = buildEnvelope({
        topic: 'kalakar.platform.audit.v1',
        eventType: 'AuditRecorded',
        eventVersion: 1,
        aggregateType: 'audit_record',
        aggregateId: mint('audit').displayId,
        payload: {},
        context: testContext(),
      });
      await transaction(pool(datname), { isolation: 'READ COMMITTED' }, (tx) =>
        writeOutbox(tx, formOf(datname), 'kalakar.platform.audit.v1', audit),
      );
      const [row] = await server.asSuperuser(datname, 'SELECT status FROM app.outbox');
      expect([datname, row?.['status']]).toEqual([datname, 'unsent']);
      await server.asSuperuser(datname, 'DELETE FROM app.outbox');
    }
  }, 60_000);
});

describe('writeOutbox', () => {
  it("commits with the state change or not at all, with the database's recorded_at", async () => {
    const before = Date.now();
    const lost = draft();
    await expect(
      transaction(pool(PIECE), { isolation: 'READ COMMITTED' }, async (tx) => {
        await writeOutbox(tx, 'standard', TOPIC, lost);
        throw new Error('business refusal');
      }),
    ).rejects.toThrow();
    const kept = await publish();
    const rows = await outbox();
    expect(rows.map((r) => r['event_id'])).toEqual([kept.event_id]);
    const envelope = parseEnvelope(rows[0]?.['envelope']);
    expect(envelope).toMatchObject(kept);
    expect(Math.abs(Date.parse(envelope.recorded_at) - before)).toBeLessThan(60_000);
  });

  it("is refused by the schema for another service's topic", async () => {
    const order = buildEnvelope({
      topic: 'kalakar.demand.order.v1',
      eventType: 'OrderPaid',
      eventVersion: 1,
      aggregateType: 'order',
      aggregateId: mint('order').displayId,
      payload: {},
      context: testContext(),
    });
    await expect(
      transaction(pool(PIECE), { isolation: 'READ COMMITTED' }, (tx) =>
        writeOutbox(tx, 'standard', 'kalakar.demand.order.v1', order),
      ),
    ).rejects.toMatchObject({ constraint: 'outbox_topic' });
  });

  it('refuses an event the catalogue does not put on the topic', async () => {
    await expect(
      transaction(pool(PIECE), { isolation: 'READ COMMITTED' }, (tx) =>
        writeOutbox(tx, 'standard', 'kalakar.demand.order.v1', draft()),
      ),
    ).rejects.toMatchObject({ code: 'EVENT.NOT_IN_CATALOGUE' });
  });
});

describe('end to end: outbox, relay, consumer, archive', () => {
  it('delivers once to each group, archives, and marks sent', async () => {
    const first = await publish();
    const consumers = [
      recording(PIECE, 'piece.synthetic'),
      recording(IDENTITY, 'identity.synthetic'),
    ];
    const result = await relay({ consumers }).sweep(source());
    expect(result).toEqual({ delivered: 1, failed: 0, parked: 0, more: false });
    expect(await effects(PIECE)).toEqual([first.event_id]);
    expect(await effects(IDENTITY)).toEqual([first.event_id]);
    const [row] = await outbox();
    expect(row).toMatchObject({ status: 'sent', attempt_count: 0 });
    const envelope = parseEnvelope(row?.['envelope']);
    const lines = await archived(TOPIC, istDay(envelope.recorded_at));
    expect(lines.filter((e) => e.event_id === first.event_id)).toEqual([envelope]);
  });

  it.each([
    ['standard', PIECE, 'piece.redelivery'],
    ['early', IDENTITY, 'identity.redelivery'],
  ])('refuses a redelivery by processed_event (%s form)', async (_form, database, group) => {
    const event = await publish();
    const subscribed = recording(database, group);
    const row = { envelope: undefined as unknown };
    [row.envelope] = (await outbox()).map((r) => r['envelope']);
    const envelope = parseEnvelope(row.envelope);
    expect(await subscribed.handle(envelope)).toBe('handled');
    expect(await subscribed.handle(envelope)).toBe('duplicate');
    // And through the relay: the row is still unsent, as after a crash before markSent.
    await relay({ consumers: [subscribed] }).sweep(source());
    await server.asSuperuser(PIECE, "UPDATE app.outbox SET status = 'unsent', sent_at = NULL");
    await relay({ consumers: [subscribed] }).sweep(source());
    expect(await effects(database)).toEqual([event.event_id]);
    const day = istDay(envelope.recorded_at);
    const copies = (await archived(TOPIC, day)).filter((e) => e.event_id === event.event_id);
    expect(copies).toHaveLength(1);
  });

  it('runs a duplicate delivered twice at the same moment only once', async () => {
    const event = await publish();
    const subscribed = recording(PIECE, 'piece.race');
    const [row] = await outbox();
    const envelope = parseEnvelope(row?.['envelope']);
    const outcomes = await Promise.all([1, 2, 3].map(() => subscribed.handle(envelope)));
    expect(outcomes.sort()).toEqual(['duplicate', 'duplicate', 'handled']);
    expect(await effects(PIECE)).toEqual([event.event_id]);
  });

  it('rolls the dedup row back with a failed effect, so the retry is not lost', async () => {
    let fail = true;
    const flaky = recording(PIECE, 'piece.flaky', async (tx, e) => {
      await record(tx, e);
      if (fail) throw new Error('synthetic');
    });
    const event = await publish();
    let now = 1_000_000;
    const r = relay({ consumers: [flaky], now: () => now });
    expect(await r.sweep(source())).toMatchObject({ delivered: 0, failed: 1 });
    expect(await effects(PIECE)).toEqual([]);
    fail = false;
    expect(await r.sweep(source())).toMatchObject({ delivered: 0 }); // still backing off
    now += 1_000;
    expect(await r.sweep(source())).toMatchObject({ delivered: 1 });
    expect(await effects(PIECE)).toEqual([event.event_id]);
  });
});

describe('order and failure', () => {
  it('keeps one aggregate in order behind a failing event, and lets others pass', async () => {
    const piece = mint('piece').displayId;
    const one = await publish(draft(piece));
    const two = await publish(draft(piece, 'PieceListed'));
    const other = await publish();
    let broken = true;
    const subscribed = recording(PIECE, 'piece.ordered', async (tx, e) => {
      if (broken && e.event_id === one.event_id) throw new Error('synthetic');
      await record(tx, e);
    });
    let now = 1_000_000;
    const r = relay({ consumers: [subscribed], now: () => now });
    await r.sweep(source());
    await r.sweep(source());
    expect(await effects(PIECE)).toEqual([other.event_id]);
    broken = false;
    now += 60_000;
    await r.sweep(source());
    expect(await effects(PIECE)).toEqual([other.event_id, one.event_id, two.event_id]);
  });

  it('parks after ten attempts, raises it once, and no longer holds the aggregate up', async () => {
    const piece = mint('piece').displayId;
    const poison = await publish(draft(piece));
    const next = await publish(draft(piece, 'PieceListed'));
    const raised: unknown[] = [];
    const subscribed = recording(PIECE, 'piece.poison', async (tx, e) => {
      if (e.event_id === poison.event_id) throw new Error('value someone@example.test');
      await record(tx, e);
    });
    let now = 1_000_000;
    const r = relay({
      consumers: [subscribed],
      now: () => now,
      onParked: (p) => raised.push(p),
    });
    for (let i = 0; i < 10; i += 1) {
      await r.sweep(source());
      now += 10 * 60_000;
    }
    await r.sweep(source());
    const rows = await outbox();
    expect(rows[0]).toMatchObject({ status: 'parked', attempt_count: 10, last_error: 'Error' });
    expect(rows[1]).toMatchObject({ status: 'sent' });
    expect(await effects(PIECE)).toEqual([next.event_id]);
    expect(raised).toHaveLength(1);
    expect(raised[0]).toMatchObject({ severity: 'P2', eventType: 'PieceCreated' });
    expect(JSON.stringify(rows)).not.toContain('example.test');
    expect(await source().counts()).toEqual({ unsent: 0, parked: 1, oldestUnsent: null });
  });

  it('parks under the word its form uses', async () => {
    const audit = buildEnvelope({
      topic: 'kalakar.platform.audit.v1',
      eventType: 'AuditRecorded',
      eventVersion: 1,
      aggregateType: 'audit_record',
      aggregateId: mint('audit').displayId,
      payload: {},
      context: testContext(),
    });
    await transaction(pool(IDENTITY), { isolation: 'READ COMMITTED' }, (tx) =>
      writeOutbox(tx, 'early', 'kalakar.platform.audit.v1', audit),
    );
    const early = postgresSource({ service: 'identity', pool: pool(IDENTITY), form: 'early' });
    const [row] = await early.sweep(1, []);
    await early.recordFailure(row?.outboxId ?? 0n, 'synthetic', true);
    const [after] = await server.asSuperuser(IDENTITY, 'SELECT status FROM app.outbox');
    expect(after).toEqual({ status: 'failed' });
    expect(await early.counts()).toMatchObject({ unsent: 0, parked: 1 });
  });

  it('marks nothing sent while the archive is down, and loses nothing', async () => {
    const event = await publish();
    const errors: unknown[] = [];
    const down: EventArchive = { append: () => Promise.reject(new Error('archive down')) };
    await relay({ archive: down, onSweepError: (service) => errors.push(service) }).sweepAll();
    expect(errors).toEqual(['piece']);
    expect((await outbox())[0]).toMatchObject({ status: 'unsent', attempt_count: 0 });
    await relay().sweepAll();
    expect((await outbox())[0]).toMatchObject({ status: 'sent', event_id: event.event_id });
  });

  it('delivers an event that commits after a later one (DM-00 §15, hazard 1)', async () => {
    let commitLate: () => void = () => undefined;
    const late = new Promise<void>((resolve) => {
      commitLate = resolve;
    });
    const first = draft();
    let inserted: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      inserted = resolve;
    });
    const slow = transaction(pool(PIECE), { isolation: 'READ COMMITTED' }, async (tx) => {
      await writeOutbox(tx, 'standard', TOPIC, first);
      inserted();
      await late;
    });
    await ready;
    const second = await publish();
    const r = relay({ consumers: [recording(PIECE, 'piece.late')] });
    await r.sweep(source());
    expect(await effects(PIECE)).toEqual([second.event_id]);
    commitLate();
    await slow;
    await r.sweep(source());
    expect(await effects(PIECE)).toEqual([second.event_id, first.event_id]);
  });

  it('drains a backlog larger than a batch', async () => {
    for (let i = 0; i < 25; i += 1) await publish();
    await relay({ consumers: [recording(PIECE, 'piece.backlog')], batchSize: 10 }).sweepAll();
    expect(await effects(PIECE)).toHaveLength(25);
  }, 30_000);

  it('never sweeps one outbox twice at once', async () => {
    for (let i = 0; i < 5; i += 1) await publish();
    const r = relay({ consumers: [recording(PIECE, 'piece.single')] });
    const s = source();
    const results = await Promise.all([r.sweep(s), r.sweep(s)]);
    expect(results[0]).toBe(results[1]);
  });
});

describe('purge', () => {
  it('deletes only rows sent more than seven days ago', async () => {
    const old = await publish();
    const recent = await publish();
    const unsent = await publish();
    await server.asSuperuser(
      PIECE,
      `UPDATE app.outbox SET status = 'sent', sent_at = clock_timestamp() - CASE WHEN event_id = $1
         THEN interval '7 days 1 minute' ELSE interval '6 days 23 hours' END WHERE event_id <> $2`,
      [old.event_id, unsent.event_id],
    );
    expect(await source().purgeSent()).toBe(1);
    expect((await outbox()).map((r) => r['event_id'])).toEqual([recent.event_id, unsent.event_id]);
  });
});

describe('the archive', () => {
  const event = (recordedAt: string): Envelope => ({ ...draft(), recorded_at: recordedAt });

  it('files an event under the India day it was recorded', async () => {
    // 18:30 UTC is midnight in India.
    const before = event('2026-08-04T18:29:59.999999Z');
    const after = event('2026-08-04T18:30:00.000000Z');
    await archive.append(TOPIC, [before, after]);
    expect((await archived(TOPIC, '2026-08-04')).map((e) => e.event_id)).toEqual([before.event_id]);
    expect((await archived(TOPIC, '2026-08-05')).map((e) => e.event_id)).toEqual([after.event_id]);
  });

  it('loses no line when two writers meet on one day', async () => {
    const events = Array.from({ length: 4 }, (_, i) =>
      event(`2026-07-01T10:00:0${i.toString()}.000000Z`),
    );
    await Promise.all(events.map((e) => archive.append(TOPIC, [e])));
    const ids = (await archived(TOPIC, '2026-07-01')).map((e) => e.event_id);
    expect([...ids].sort()).toEqual(events.map((e) => e.event_id).sort());
  });

  it('adds a line once', async () => {
    const one = event('2026-07-02T10:00:00.000000Z');
    await archive.append(TOPIC, [one, one]);
    await archive.append(TOPIC, [one]);
    expect(await archived(TOPIC, '2026-07-02')).toHaveLength(1);
  });
});
