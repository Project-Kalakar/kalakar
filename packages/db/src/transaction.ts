import { AsyncLocalStorage } from 'node:async_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import type pg from 'pg';
import { DbError, isRetryable } from './errors.js';

/** DM-00 §22: which to use is fixed per operation. REPEATABLE READ is for reporting, read-only. */
export type Isolation = 'READ COMMITTED' | 'SERIALIZABLE' | 'REPEATABLE READ';

declare const txBrand: unique symbol;

/**
 * An open transaction. Only `transaction` makes one, so a function that takes a `Tx` (the outbox
 * writer, the dedup insert) can only run inside the caller's transaction.
 */
export interface Tx {
  readonly [txBrand]: true;
  readonly query: <R extends pg.QueryResultRow = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ) => Promise<pg.QueryResult<R>>;
}

export interface TransactionOptions {
  readonly isolation: Isolation;
  /** Called before each retry, for a metric; the caller of the operation never sees one. */
  readonly onRetry?: (attempt: number, error: unknown) => void;
}

const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 10;

const open = new AsyncLocalStorage<true>();

/**
 * Runs `work` in one transaction and commits it.
 *
 * On a serialization failure or a deadlock (SQLSTATE 40001, 40P01), at any statement or at the
 * commit, everything is rolled back and `work` runs again from the start, so it recomputes what
 * it writes from what it then reads: five attempts in all, with jittered backoff. Any other
 * error, every business refusal included, is thrown at once (DM-00 §22).
 *
 * `work` must therefore have no effect outside the transaction: no call to a provider or to
 * another service, and no lock held across one.
 */
export async function transaction<T>(
  pool: pg.Pool,
  options: TransactionOptions,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  // On the same pool, a second connection could wait for ever for the first. On another
  // service's, it would hold this one's locks across a call (plan §B1.9).
  if (open.getStore() === true) throw new DbError('DB.NESTED_TRANSACTION');
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await open.run(true, () => once(pool, options.isolation, work));
    } catch (error) {
      if (!isRetryable(error)) throw error;
      if (attempt === MAX_ATTEMPTS) {
        throw new DbError('DB.RETRIES_EXHAUSTED', `${MAX_ATTEMPTS.toString()} attempts`, {
          cause: error,
        });
      }
      options.onRetry?.(attempt, error);
      // Full jitter: two losers of one race must not meet again at the same instant.
      await delay(Math.random() * BASE_DELAY_MS * 2 ** attempt);
    }
  }
}

async function once<T>(
  pool: pg.Pool,
  isolation: Isolation,
  work: (tx: Tx) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  let over = false;
  const tx = {
    query: async (sql: string, params: readonly unknown[] = []) => {
      if (over) throw new DbError('DB.TRANSACTION_OVER');
      return client.query(sql, [...params]);
    },
  } as unknown as Tx;
  try {
    const mode = isolation === 'REPEATABLE READ' ? 'READ ONLY' : 'READ WRITE';
    await client.query(`BEGIN ISOLATION LEVEL ${isolation} ${mode}`);
    const result = await work(tx);
    over = true;
    const commit = await client.query('COMMIT');
    // PostgreSQL answers COMMIT of a failed transaction with ROLLBACK and no error: `work`
    // swallowed a failed statement, and nothing was written.
    if (commit.command !== 'COMMIT') throw new DbError('DB.TRANSACTION_OVER', 'rolled back');
    return result;
  } catch (error) {
    over = true;
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      broken = rollbackError instanceof Error ? rollbackError : new Error('rollback failed');
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
