import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { mint, startPostgres, type TestPostgres } from '@kalakar/testing';
import {
  DbError,
  createPool,
  guardCode,
  lockInKeyOrder,
  refusedBy,
  sqlState,
  transaction,
  type Pool,
  type Tx,
} from '../../src/index.js';

const DB = 'kalakar_identity';
const APP = 'kalakar_identity_app';

let server: TestPostgres;
let pool: Pool;

beforeAll(async () => {
  server = await startPostgres(['DM-02']);
  // A synthetic table beside the shipped schema, for the tests only.
  await server.asSuperuser(
    DB,
    `CREATE TABLE app.synthetic_row (synthetic_id uuid PRIMARY KEY, v bigint NOT NULL, d date,
       CONSTRAINT synthetic_row_positive CHECK (v >= 0));
     GRANT SELECT, INSERT, UPDATE, DELETE ON app.synthetic_row TO ${APP}`,
  );
  pool = createPool({ ...server.connection(DB, APP), max: 3 });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

const a = mint('evt', new Date(1_700_000_000_000)).id;
const b = mint('evt', new Date(1_700_000_001_000)).id;

beforeEach(async () => {
  await server.asSuperuser(DB, 'TRUNCATE app.synthetic_row');
  await server.asSuperuser(DB, 'INSERT INTO app.synthetic_row VALUES ($1, 0), ($2, 0)', [a, b]);
});

const read = async (tx: Tx, id: string) => {
  const { rows } = await tx.query<{ v: bigint }>(
    'SELECT v FROM app.synthetic_row WHERE synthetic_id = $1',
    [id],
  );
  return rows[0]?.v ?? -1n;
};
const write = (tx: Tx, id: string, v: bigint) =>
  tx.query('UPDATE app.synthetic_row SET v = $2 WHERE synthetic_id = $1', [id, v]);

/** Resolves when `count` callers have arrived: forces two transactions to overlap. */
function barrier(count: number): () => Promise<void> {
  let arrived = 0;
  let release: () => void = () => undefined;
  const all = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    arrived += 1;
    if (arrived === count) release();
    return all;
  };
}

describe('createPool', () => {
  it('reads bigint as bigint and date as calendar text', async () => {
    const { rows } = await pool.query<Record<string, unknown>>(
      "SELECT 9223372036854775807::bigint AS big, '2026-04-01'::date AS day, current_user AS me",
    );
    expect(rows[0]).toEqual({ big: 9223372036854775807n, day: '2026-04-01', me: APP });
  });

  it('writes a bigint exactly', async () => {
    await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => write(tx, a, 2n ** 60n + 1n));
    expect(await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => read(tx, a))).toBe(
      2n ** 60n + 1n,
    );
  });

  it('keeps the session in UTC', async () => {
    const { rows } = await pool.query('SHOW timezone');
    expect(rows).toEqual([{ TimeZone: 'UTC' }]);
  });
});

describe('transaction', () => {
  it.each(['READ COMMITTED', 'SERIALIZABLE', 'REPEATABLE READ'] as const)(
    'runs at %s',
    async (isolation) => {
      const level = await transaction(pool, { isolation }, async (tx) => {
        const { rows } = await tx.query<{ l: string }>(
          "SELECT current_setting('transaction_isolation') AS l",
        );
        return rows[0]?.l;
      });
      expect(level).toBe(isolation.toLowerCase());
    },
  );

  it('refuses a write under REPEATABLE READ, which is for reporting', async () => {
    const error: unknown = await transaction(pool, { isolation: 'REPEATABLE READ' }, (tx) =>
      write(tx, a, 1n),
    ).catch((e: unknown) => e);
    expect(sqlState(error)).toBe('25006');
  });

  it('rolls everything back when the work throws, and gives the connection back', async () => {
    for (let i = 0; i < 10; i += 1) {
      await expect(
        transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
          await write(tx, a, 5n);
          throw new Error('business refusal');
        }),
      ).rejects.toThrow('business refusal');
    }
    expect(await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => read(tx, a))).toBe(0n);
  });

  it('never reports success when a swallowed error made PostgreSQL roll back', async () => {
    await expect(
      transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await write(tx, b, 7n);
        await write(tx, a, -1n).catch(() => undefined);
      }),
    ).rejects.toMatchObject({ code: 'DB.TRANSACTION_OVER' });
    expect(await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => read(tx, b))).toBe(0n);
  });

  it('refuses a transaction inside a transaction', async () => {
    await expect(
      transaction(pool, { isolation: 'READ COMMITTED' }, () =>
        transaction(pool, { isolation: 'READ COMMITTED' }, () => Promise.resolve()),
      ),
    ).rejects.toMatchObject({ code: 'DB.NESTED_TRANSACTION' });
  });

  it('refuses to use a transaction after it is over', async () => {
    let kept: Tx | undefined;
    await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => {
      kept = tx;
      return Promise.resolve();
    });
    await expect(kept?.query('SELECT 1')).rejects.toMatchObject({ code: 'DB.TRANSACTION_OVER' });
  });
});

describe('retry', () => {
  it('reruns a serialization failure from the start, recomputing what it writes', async () => {
    const meet = barrier(2);
    const retries: number[] = [];
    let runs = 0;
    const increment = async (tx: Tx) => {
      runs += 1;
      const seen = await read(tx, a);
      if (runs <= 2) await meet(); // both have read 0 before either writes
      await write(tx, a, seen + 1n);
    };
    const options = {
      isolation: 'SERIALIZABLE' as const,
      onRetry: (attempt: number) => retries.push(attempt),
    };
    await Promise.all([
      transaction(pool, options, increment),
      transaction(pool, options, increment),
    ]);
    expect(await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => read(tx, a))).toBe(2n);
    expect(retries).toEqual([1]);
    expect(runs).toBe(3);
  });

  it('reruns a write skew, which only SERIALIZABLE can see', async () => {
    const meet = barrier(2);
    let runs = 0;
    // Rule: at most one of the two rows may be 1.
    const claim = (id: string) => async (tx: Tx) => {
      runs += 1;
      const taken = (await read(tx, a)) + (await read(tx, b));
      if (runs <= 2) await meet();
      if (taken > 0n) return false;
      await write(tx, id, 1n);
      return true;
    };
    const results = await Promise.all([
      transaction(pool, { isolation: 'SERIALIZABLE' }, claim(a)),
      transaction(pool, { isolation: 'SERIALIZABLE' }, claim(b)),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it('reruns a deadlock victim', async () => {
    const meet = barrier(2);
    let runs = 0;
    const both = (first: string, second: string) => async (tx: Tx) => {
      runs += 1;
      const mine = runs;
      await write(tx, first, 1n);
      if (mine <= 2) await meet();
      await write(tx, second, 1n);
    };
    await Promise.all([
      transaction(pool, { isolation: 'READ COMMITTED' }, both(a, b)),
      transaction(pool, { isolation: 'READ COMMITTED' }, both(b, a)),
    ]);
    expect(runs).toBe(3);
  });

  it('gives up after five attempts', async () => {
    let runs = 0;
    const error: unknown = await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      runs += 1;
      await tx.query("DO $$ BEGIN RAISE EXCEPTION 'synthetic' USING ERRCODE = '40001'; END $$");
    }).catch((e: unknown) => e);
    expect(runs).toBe(5);
    expect(error).toBeInstanceOf(DbError);
    expect(sqlState((error as DbError).cause)).toBe('40001');
  });

  it.each([
    ['a constraint', 'UPDATE app.synthetic_row SET v = -1', '23514'],
    ['a missing grant', 'TRUNCATE app.synthetic_row', '42501'],
    ['a lock timeout', "DO $$ BEGIN RAISE EXCEPTION 'x' USING ERRCODE = '55P03'; END $$", '55P03'],
  ])('never retries %s', async (_name, sql, state) => {
    let runs = 0;
    const error: unknown = await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      runs += 1;
      await tx.query(sql);
    }).catch((e: unknown) => e);
    expect([runs, sqlState(error)]).toEqual([1, state]);
  });
});

describe('lockInKeyOrder', () => {
  it('locks in ascending key order whatever order it was asked, so nothing deadlocks', async () => {
    let runs = 0;
    const work = (ids: string[]) => async (tx: Tx) => {
      runs += 1;
      const locked = await lockInKeyOrder(tx, { table: 'synthetic_row', key: 'synthetic_id' }, ids);
      expect(locked).toEqual([a, b]);
      await write(tx, a, (await read(tx, a)) + 1n);
    };
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        transaction(pool, { isolation: 'READ COMMITTED' }, work(i % 2 === 0 ? [a, b] : [b, a])),
      ),
    );
    expect(runs).toBe(12);
    expect(await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) => read(tx, a))).toBe(12n);
  });

  it('returns only the rows that exist', async () => {
    const missing = mint('evt').id;
    const locked = await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
      lockInKeyOrder(tx, { table: 'synthetic_row', key: 'synthetic_id', mode: 'SHARE' }, [
        missing,
        b,
      ]),
    );
    expect(locked).toEqual([b]);
  });

  it('refuses a name that is not a plain identifier', async () => {
    await expect(
      transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
        lockInKeyOrder(tx, { table: 'x; DROP TABLE y', key: 'id' }, []),
      ),
    ).rejects.toMatchObject({ code: 'DB.BAD_IDENTIFIER' });
  });
});

describe('errors', () => {
  it("recognises a partition's constraint as its table's", async () => {
    const insert = (tx: Tx) =>
      tx.query(
        `INSERT INTO app.processed_event (consumer_group, event_id, event_type, source_topic)
         VALUES ('synthetic.test', $1, 'PieceCreated', 'kalakar.supply.piece.v1')`,
        [event],
      );
    const event = mint('evt').id;
    await transaction(pool, { isolation: 'READ COMMITTED' }, insert);
    const error: unknown = await transaction(pool, { isolation: 'READ COMMITTED' }, insert).catch(
      (e: unknown) => e,
    );
    expect(refusedBy(error, 'processed_event', 'pk')).toBe(true);
    expect(refusedBy(error, 'processed', 'pk')).toBe(false);
    expect(refusedBy(error, 'processed_event', 'uuidv7')).toBe(false);
  });

  it("reads a schema guard's code", async () => {
    const error: unknown = await server
      .asSuperuser(DB, "DO $$ BEGIN RAISE EXCEPTION 'KLK.SYNTHETIC_GUARD: detail'; END $$")
      .catch((e: unknown) => e);
    expect(guardCode(error)).toBe('KLK.SYNTHETIC_GUARD');
    expect(guardCode(new Error('KLK.NOT_FROM_THE_DATABASE: x'))).toBeUndefined();
  });
});
