import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, sqlState, transaction, type Pool } from '@kalakar/db';
import { createMongo } from '@kalakar/mongo';
import { mint, startMongo, startPostgres, type TestPostgres } from '@kalakar/testing';
import { switchEngaged, switchEngagedInMongo } from '../../src/index.js';

// Every PostgreSQL data model that ships a switch, and what it is seeded as. `custom_builds` ships
// open and is engaged through the admin console at stage 4 (plan §B6, §B15).
const SEEDS: [string, string, boolean][] = [
  ['kalakar_artisan', 'artisan_self_registration', false],
  ['kalakar_campaign', 'consumer_coupons', false],
  ['kalakar_eng_commission', 'custom_builds', false],
  ['kalakar_eng_commission', 'full_commission', true],
];

let server: TestPostgres;
const pools = new Map<string, Pool>();
const pool = (database: string): Pool => {
  const found = pools.get(database) ?? createPool(server.connection(database, `${database}_app`));
  pools.set(database, found);
  return found;
};

beforeAll(async () => {
  server = await startPostgres(['DM-05', 'DM-14', 'DM-18']);
}, 180_000);

afterAll(async () => {
  await Promise.all([...pools.values()].map((p) => p.end()));
  await server.stop();
});

describe('switchEngaged, against the shipped schemas, as the app role', () => {
  it.each(SEEDS)('%s: %s is seeded engaged = %p', async (database, key, engaged) => {
    expect(await switchEngaged(pool(database), key)).toBe(engaged);
  });

  it.each(SEEDS.map(([database, key]) => [database, key]))(
    '%s: %s reads as engaged when its row is missing',
    async (database, key) => {
      const [row] = await server.asSuperuser(
        database,
        'DELETE FROM app.kill_switch WHERE switch_key = $1 RETURNING is_engaged, engaged_reason, changed_by',
        [key],
      );
      expect(await switchEngaged(pool(database), key)).toBe(true);
      await server.asSuperuser(
        database,
        'INSERT INTO app.kill_switch (switch_key, is_engaged, engaged_reason, changed_by) VALUES ($1, $2, $3, $4)',
        [key, row?.['is_engaged'], row?.['engaged_reason'], row?.['changed_by']],
      );
    },
  );

  it('reads an unknown switch as engaged', async () => {
    expect(await switchEngaged(pool('kalakar_artisan'), 'no_such_switch')).toBe(true);
  });

  it('sees a change at once, in the next statement of a transaction', async () => {
    const key = 'artisan_self_registration';
    const seen = await transaction(
      pool('kalakar_artisan'),
      { isolation: 'READ COMMITTED' },
      async (tx) => {
        const before = await switchEngaged(tx, key);
        await server.asSuperuser(
          'kalakar_artisan',
          `UPDATE app.kill_switch SET is_engaged = true, engaged_reason = 'synthetic',
             changed_by = $2, changed_at = clock_timestamp() WHERE switch_key = $1`,
          [key, mint('user').displayId],
        );
        return [before, await switchEngaged(tx, key)];
      },
    );
    expect(seen).toEqual([false, true]);
  });

  it('throws in a database with no switch table, rather than reading "not engaged"', async () => {
    const other = createPool(server.connection('kalakar_eng_order', 'kalakar_eng_order_app'));
    const error: unknown = await switchEngaged(other, 'x').catch((e: unknown) => e);
    await other.end();
    expect(sqlState(error)).toBe('42P01');
  });
});

describe('switchEngagedInMongo, against DM-16', () => {
  it('reads the seed, and engaged when the document is missing', async () => {
    const mongo = await startMongo(['DM-16']);
    const support = createMongo({ uri: mongo.rootUri, database: 'kalakar_support' });
    try {
      const seeded = await support.db
        .collection<{ _id: string; is_engaged: boolean }>('kill_switch')
        .find()
        .toArray();
      expect(seeded.map((d) => [d._id, d.is_engaged])).toEqual([['support_assistant', true]]);
      expect(await switchEngagedInMongo(support.db, 'support_assistant')).toBe(true);
      expect(await switchEngagedInMongo(support.db, 'no_such_switch')).toBe(true);
      await support.db.collection<{ _id: string }>('kill_switch').updateOne(
        { _id: 'support_assistant' },
        {
          $set: { is_engaged: false, changed_by: mint('user').displayId, changed_at: new Date() },
          $unset: { engaged_reason: '' },
        },
      );
      expect(await switchEngagedInMongo(support.db, 'support_assistant')).toBe(false);
    } finally {
      await support.close();
      await mongo.stop();
    }
  }, 240_000);
});
