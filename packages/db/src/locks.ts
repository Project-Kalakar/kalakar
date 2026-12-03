import { DbError } from './errors.js';
import type { Tx } from './transaction.js';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

/**
 * Locks several rows of one kind in ascending primary-key order, always (DM-00 §22): two
 * transactions that want the same rows then queue instead of deadlocking.
 *
 * Returns the keys found, in that order. A missing row is the caller's question.
 */
export async function lockInKeyOrder(
  tx: Tx,
  target: { readonly table: string; readonly key: string; readonly mode?: 'UPDATE' | 'SHARE' },
  ids: readonly string[],
): Promise<string[]> {
  if (!IDENTIFIER.test(target.table) || !IDENTIFIER.test(target.key)) {
    throw new DbError('DB.BAD_IDENTIFIER');
  }
  // The sort happens below the lock step, so rows are locked in the order returned.
  const { rows } = await tx.query<{ id: string }>(
    `SELECT ${target.key}::text AS id FROM app.${target.table}
      WHERE ${target.key} = ANY($1::uuid[]) ORDER BY ${target.key} FOR ${target.mode ?? 'UPDATE'}`,
    [[...ids]],
  );
  return rows.map((row) => row.id);
}
