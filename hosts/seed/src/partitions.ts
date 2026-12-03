import { transaction, type Pool } from '@kalakar/db';
import { readHorizons } from './horizon.js';
import { daysToMonthEnd, firstDay, monthOf, monthText, type Month } from './ist.js';

/** A month function the schemas give (plan §B9), and a table it extends. */
export interface MonthFunction {
  readonly database: string;
  readonly functionName: string;
  readonly table: string;
}

/**
 * The six of plan §B9, and the six engines' (decision 0016). Each schema grants its function to
 * its `_owner` alone.
 */
export const MONTH_FUNCTIONS: readonly MonthFunction[] = [
  { database: 'kalakar_identity', functionName: 'add_auth_event_month', table: 'auth_event' },
  {
    database: 'kalakar_vault',
    functionName: 'add_detokenisation_log_month',
    table: 'detokenisation_log',
  },
  { database: 'kalakar_payment', functionName: 'add_gateway_event_month', table: 'gateway_event' },
  {
    database: 'kalakar_logistics',
    functionName: 'add_tracking_event_month',
    table: 'tracking_event',
  },
  { database: 'kalakar_hub', functionName: 'add_stock_movement_month', table: 'stock_movement' },
  { database: 'kalakar_audit', functionName: 'add_audit_month', table: 'audit_record' },
  { database: 'kalakar_eng_order', functionName: 'add_month', table: 'processed_event' },
  { database: 'kalakar_eng_corporate', functionName: 'add_month', table: 'processed_event' },
  { database: 'kalakar_eng_pricing', functionName: 'add_month', table: 'processed_event' },
  { database: 'kalakar_eng_promise', functionName: 'add_month', table: 'promise_computation' },
  { database: 'kalakar_eng_payout', functionName: 'add_month', table: 'processed_event' },
  { database: 'kalakar_eng_commission', functionName: 'add_month', table: 'processed_event' },
];

const DAYS_BEFORE_MONTH_END = 10;

export interface MonthResult {
  readonly database: string;
  readonly functionName: string;
  readonly added: readonly Month[];
  readonly lastMonth: Month;
}

/**
 * Whether the monthly run is due: from ten days before the month's end to its last day. The job
 * looks every day, so a host that was down on the day still runs it, and a second run changes
 * nothing.
 */
export function monthRunDue(now: Date): boolean {
  return daysToMonthEnd(now) <= DAYS_BEFORE_MONTH_END;
}

/** The month after next (plan §B9). */
export function targetMonth(now: Date): Month {
  return monthOf(now) + 2;
}

/**
 * Makes sure a table has a partition for every month up to `target`, by calling its schema's own
 * month function for each missing one. `pool` is the `_migrator`'s; the call runs as `_owner`
 * (DM-00 §10), which every later migration does too.
 */
export async function ensureMonths(
  pool: Pool,
  spec: MonthFunction,
  target: Month,
): Promise<MonthResult> {
  const last = await lastMonth(pool, spec);
  const missing = Array.from({ length: Math.max(0, target - last) }, (_, i) => last + 1 + i);
  for (const month of missing) {
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      await tx.query(`SET LOCAL ROLE ${spec.database}_owner`);
      await tx.query(`SELECT app.${spec.functionName}($1::date)`, [firstDay(month)]);
    });
  }
  const reached = await lastMonth(pool, spec);
  if (reached < target) {
    throw new Error(`${spec.database}.${spec.functionName}: reached ${monthText(reached)} only`);
  }
  return {
    database: spec.database,
    functionName: spec.functionName,
    added: missing,
    lastMonth: reached,
  };
}

async function lastMonth(pool: Pool, spec: MonthFunction): Promise<Month> {
  const horizons = await readHorizons(spec.database, pool);
  const found = horizons.find(({ table }) => table === spec.table)?.lastMonth;
  // With no month at all there is nothing to continue from: a person must look.
  if (found === undefined || found === null) throw new Error(`${spec.table}: no partition found`);
  return found;
}
