import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { mint, startMongo, type TestMongo } from '@kalakar/testing';
import {
  createMongo,
  readClauseNames,
  refusalOf,
  type ClauseNames,
  type ServiceMongo,
} from '../../src/index.js';

interface Dedup {
  _id: string;
  consumer_group: string;
  event_id: string;
  topic: string;
  processed_at: Date;
}

let server: TestMongo;
let app: ServiceMongo;
let names: ClauseNames;

beforeAll(async () => {
  server = await startMongo(['DM-10', 'DM-15', 'DM-16']);
  app = createMongo({
    uri: server.appUri('DM-10', 'kalakar_catalogue'),
    database: 'kalakar_catalogue',
  });
  const root = createMongo({ uri: server.rootUri, database: 'kalakar_catalogue' });
  names = await readClauseNames(root.db);
  await root.close();
}, 300_000);

afterAll(async () => {
  await app.close();
  await server.stop();
});

const dedup = (over: Partial<Dedup> = {}): Dedup => ({
  _id: mint('evt').id,
  consumer_group: 'catalogue.synthetic',
  event_id: mint('evt').id,
  topic: 'kalakar.supply.piece.v1',
  processed_at: new Date(),
  ...over,
});
const processed = () => app.db.collection<Dedup>('processed_event');
const refusalFrom = async (run: Promise<unknown>) => {
  const error: unknown = await run.then(
    () => undefined,
    (e: unknown) => e,
  );
  return refusalOf(error, 'processed_event', names);
};

describe('clause names', () => {
  it('are read for every collection of all four databases, each name its collection’s own', async () => {
    for (const database of ['catalogue', 'media', 'notification', 'support']) {
      const root = createMongo({ uri: server.rootUri, database: `kalakar_${database}` });
      try {
        const found = Object.entries(await readClauseNames(root.db));
        if (database === 'media') {
          expect(found).toHaveLength(9);
          expect(found.find(([name]) => name === 'purge_plan')?.[1]).toContain(
            'purge_plan_own_keys',
          );
          expect(found.find(([name]) => name === 'asset')?.[1]).toContain('asset_video_measured');
          expect(await root.db.collection('intake_rule_version').countDocuments()).toBe(0);
          const rows = await root.db
            .collection<{ _id: string; collection: string; pipeline_json: string }>('invariant')
            .find()
            .toArray();
          expect(rows).toHaveLength(18);
          for (const row of rows) {
            const pipeline = JSON.parse(row.pipeline_json) as Record<string, unknown>[];
            expect(await root.db.collection(row.collection).aggregate(pipeline).toArray()).toEqual(
              [],
            );
          }
          const index = await root.db.collection('purge_plan').indexes();
          expect(index).toContainEqual(
            expect.objectContaining({ name: 'purge_plan_one_per_asset', unique: true }),
          );
          const media = createMongo({
            uri: server.appUri('DM-15', 'kalakar_media'),
            database: 'kalakar_media',
          });
          try {
            expect(await media.db.collection('purge_plan').countDocuments()).toBe(0);
            await expect(media.db.collection('purge_plan').deleteOne({})).rejects.toMatchObject({
              code: 13,
            });
          } finally {
            await media.close();
          }
        }
        expect(found.length).toBeGreaterThan(5);
        for (const [collection, clauses] of found) {
          expect(clauses.length).toBeGreaterThan(0);
          expect(new Set(clauses).size).toBe(clauses.length);
          for (const clause of clauses) expect(clause.startsWith(collection)).toBe(true);
        }
      } finally {
        await root.close();
      }
    }
  });

  it('cannot be read by the app user, so a service stores them', async () => {
    await expect(readClauseNames(app.db)).rejects.toMatchObject({ code: 13 });
  });
});

describe('a refused write, against the shipped DM-10 schema', () => {
  it('is named by exactly its clause', async () => {
    await processed().insertOne(dedup());
    expect(
      await refusalFrom(processed().insertOne(dedup({ consumer_group: 'order.synthetic' }))),
    ).toEqual({
      kind: 'clause',
      collection: 'processed_event',
      clauses: ['processed_event_group_is_own'],
    });
    expect(await refusalFrom(processed().insertOne(dedup({ event_id: 'x' })))).toMatchObject({
      clauses: ['processed_event_id_format'],
    });
  });

  it('is named by its unique index', async () => {
    const first = dedup();
    await processed().insertOne(first);
    const again = await refusalFrom(processed().insertOne(dedup({ event_id: first.event_id })));
    expect(again).toEqual({
      kind: 'unique',
      collection: 'processed_event',
      index: 'processed_event_once',
    });
  });

  it('is named as a grant when the app role has none', async () => {
    expect(await refusalFrom(processed().deleteMany({}))).toEqual({
      kind: 'grant',
      collection: 'processed_event',
    });
  });

  it('includes another service’s database', async () => {
    const other = createMongo({
      uri: server.appUri('DM-10', 'kalakar_catalogue'),
      database: 'kalakar_media',
    });
    await expect(other.db.collection('outbox').findOne({})).rejects.toMatchObject({ code: 13 });
    await other.close();
  });
});

describe('transaction', () => {
  it('commits together or not at all', async () => {
    const kept = dedup();
    const lost = dedup();
    await app.transaction((session) => processed().insertOne(kept, { session }));
    await expect(
      app.transaction(async (session) => {
        await processed().insertOne(lost, { session });
        throw new Error('business refusal');
      }),
    ).rejects.toThrow('business refusal');
    const found = await processed()
      .find({ _id: { $in: [kept._id, lost._id] } })
      .toArray();
    expect(found.map((d) => d._id)).toEqual([kept._id]);
  });

  it('reruns the work after a write conflict', async () => {
    const outcomes = { runs: 0 };
    const root = createMongo({ uri: server.rootUri, database: 'kalakar_synthetic' });
    const counter = root.db.collection<{ _id: string; n: number }>('counter');
    await counter.insertOne({ _id: 'c', n: 0 });
    await Promise.all(
      Array.from({ length: 5 }, () =>
        root.transaction(async (session) => {
          outcomes.runs += 1;
          const found = await counter.findOne({ _id: 'c' }, { session });
          await counter.updateOne({ _id: 'c' }, { $set: { n: (found?.n ?? 0) + 1 } }, { session });
        }),
      ),
    );
    expect(await counter.findOne({ _id: 'c' })).toEqual({ _id: 'c', n: 5 });
    expect(outcomes.runs).toBeGreaterThan(5);
    await root.close();
  });
});
