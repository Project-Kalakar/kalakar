import pg from 'pg';

export type DbErrorCode =
  'DB.NESTED_TRANSACTION' | 'DB.TRANSACTION_OVER' | 'DB.BAD_IDENTIFIER' | 'DB.RETRIES_EXHAUSTED';

export class DbError extends Error {
  override readonly name = 'DbError';
  constructor(
    readonly code: DbErrorCode,
    detail?: string,
    options?: ErrorOptions,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`, options);
  }
}

/** The SQLSTATE of a PostgreSQL error, or undefined for anything else. */
export function sqlState(error: unknown): string | undefined {
  return error instanceof pg.DatabaseError ? error.code : undefined;
}

/** The name of the constraint that refused a write. */
export function constraintOf(error: unknown): string | undefined {
  return error instanceof pg.DatabaseError ? error.constraint : undefined;
}

/**
 * Whether a constraint refused the write. A partitioned table's refusal names the partition's
 * constraint (`processed_event_2026_10_pk` for `processed_event_pk`), so the name is matched by
 * its table prefix and its suffix (DM-00 §11, §15). DM-01, DM-02 and DM-05 write the month as
 * `2026m10`, the other models as `2026_10`.
 */
export function refusedBy(error: unknown, table: string, suffix: string): boolean {
  const name = constraintOf(error);
  return (
    name !== undefined && new RegExp(`^${table}(_[0-9]{4}[_m][0-9]{2})?_${suffix}$`).test(name)
  );
}

/** The `KLK.…` code a schema's guard raised, if this is one. */
export function guardCode(error: unknown): string | undefined {
  if (!(error instanceof pg.DatabaseError)) return undefined;
  return /^(KLK\.[A-Z_]+)/.exec(error.message)?.[1];
}

/** Serialization failure or deadlock: the only errors that are retried (DM-00 §22). */
export function isRetryable(error: unknown): boolean {
  const state = sqlState(error);
  return state === '40001' || state === '40P01';
}
