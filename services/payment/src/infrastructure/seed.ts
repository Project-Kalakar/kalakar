import { INVOICE_SERIES } from '@kalakar/contracts';
import { createPool, databaseSettings, transaction } from '@kalakar/db';
import { DATABASE, OWNER } from '../application/deps.js';

/**
 * The financial years whose counters exist: from the first, 2026-27, for twelve years. A missing
 * counter stops all invoicing on 1 April, so DM-04 §12 makes it a deployment step and not a job.
 */
const YEARS = Array.from({ length: 12 }, (_, n) => `${String(26 + n)}-${String(27 + n)}`);

/** Insert-if-absent: a counter that has given numbers is never set back. */
export async function seedCounters(env: Readonly<Record<string, string | undefined>>) {
  const pool = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(`SET LOCAL ROLE ${OWNER}`);
      await tx.query(
        `INSERT INTO app.series_counter (series, financial_year)
         SELECT s, y FROM unnest($1::text[]) s, unnest($2::text[]) y ON CONFLICT DO NOTHING`,
        [INVOICE_SERIES, YEARS],
      );
    });
  } finally {
    await pool.end();
  }
}
