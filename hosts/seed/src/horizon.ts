import type { Pool } from '@kalakar/db';
import { isUuidV7, uuidV7Time } from '@kalakar/ids';
import { monthOf, monthStart, monthText, type Month } from './ist.js';

/** How far a month-partitioned table's partitions reach. */
export interface Horizon {
  readonly database: string;
  readonly table: string;
  /** The last month with a partition; null when there is none at all. */
  readonly lastMonth: Month | null;
}

/** Flagged when the last month is under this many months away (plan §B9). */
const ALARM_MONTHS = 3;

/** Every month-partitioned table of a database and how far it reaches. */
export async function readHorizons(
  database: string,
  pool: Pick<Pool, 'query'>,
): Promise<Horizon[]> {
  const { rows } = await pool.query<{ table: string; bounds: string[] }>(
    `SELECT p.relname AS table,
            COALESCE(array_agg(pg_get_expr(c.relpartbound, c.oid))
                       FILTER (WHERE c.oid IS NOT NULL), '{}') AS bounds
       FROM pg_partitioned_table pt
       JOIN pg_class p ON p.oid = pt.partrelid
       JOIN pg_namespace n ON n.oid = p.relnamespace AND n.nspname = 'app'
       LEFT JOIN pg_inherits i ON i.inhparent = p.oid
       LEFT JOIN pg_class c ON c.oid = i.inhrelid
      WHERE pt.partstrat = 'r'
      GROUP BY p.relname ORDER BY p.relname`,
  );
  return rows.map(({ table, bounds }) => {
    const ends = bounds.map(upperBound).filter((end) => end !== null);
    const last = ends.length === 0 ? null : Math.max(...ends.map((end) => end.getTime()));
    // The upper bound is the first instant after the last month.
    return { database, table, lastMonth: last === null ? null : monthOf(new Date(last - 1)) };
  });
}

/**
 * The tables to raise: those whose last month is under three months away. Partitions built to
 * December 2027 are raised from 1 September 2027 (plan §B9), and every month after.
 */
export function shortHorizons(horizons: readonly Horizon[], now: Date): Horizon[] {
  return horizons.filter(
    ({ lastMonth }) =>
      lastMonth === null || now.getTime() >= monthStart(lastMonth - ALARM_MONTHS).getTime(),
  );
}

export function describeHorizon({ database, table, lastMonth }: Horizon): string {
  const reach = lastMonth === null ? 'has no partition' : `ends ${monthText(lastMonth)}`;
  return `${database}.${table} ${reach}`;
}

/** The instant after a range partition's last row: its bound is a UUIDv7 or an instant. */
export function upperBound(expression: string): Date | null {
  const bound = /^FOR VALUES FROM \('[^']*'\) TO \('([^']*)'\)$/.exec(expression)?.[1];
  if (bound === undefined) {
    if (expression === 'DEFAULT') return null;
    throw new Error(`partition bound not understood: ${expression}`);
  }
  if (isUuidV7(bound)) return uuidV7Time(bound);
  // uuidv7_floor gives a bare millisecond with no version bits: it only compares.
  const floor = /^([0-9a-f]{8})-([0-9a-f]{4})-0000-0000-000000000000$/.exec(bound);
  if (floor?.[1] !== undefined && floor[2] !== undefined) {
    return new Date(Number.parseInt(floor[1] + floor[2], 16));
  }
  const at = new Date(bound.replace(' ', 'T').replace(/([+-][0-9]{2})$/, '$1:00'));
  if (Number.isNaN(at.getTime())) throw new Error(`partition bound not understood: ${bound}`);
  return at;
}
