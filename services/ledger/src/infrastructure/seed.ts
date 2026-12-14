import { createPool, databaseSettings, transaction } from '@kalakar/db';
import { DATABASE, OWNER } from '../application/deps.js';
import { BANK_ACCOUNTS, CHART, RESERVE, normalSide } from '../domain/chart.js';

/**
 * The chart of accounts (task 2.26) and the reserve at nothing (DM-03 §13): reference the service
 * reads and cannot write. Insert-if-absent, so a reserve with money in it is never set back.
 */
export async function seedBooks(env: Readonly<Record<string, string | undefined>>): Promise<void> {
  const pool = createPool({ ...databaseSettings(env, DATABASE, 'migrator'), max: 1 });
  try {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(`SET LOCAL ROLE ${OWNER}`);
      for (const [code, name, type] of CHART) {
        await tx.query(
          `INSERT INTO app.account (account_code, account_name, account_type, normal_balance,
             is_reserve, is_bank_reconciled) VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (account_code) DO NOTHING`,
          [code, name, type, normalSide(type), code === RESERVE, BANK_ACCOUNTS.includes(code)],
        );
      }
      await tx.query(
        `INSERT INTO app.reserve_balance (currency_code, balance_minor) VALUES ('INR', 0)
         ON CONFLICT (currency_code) DO NOTHING`,
      );
    });
  } finally {
    await pool.end();
  }
}
