import type { BusinessMonth, SupplyFigures } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';

// Descriptive sample only. No operational threshold or production score (0107).
export async function sampleSupply(pool: Pool, month: BusinessMonth): Promise<SupplyFigures> {
  const { rows } = await pool.query<SupplyFigures & Record<string, unknown>>(
    `
 SELECT count(*)::int AS observed,
 count(*) FILTER (WHERE on_time_rate_bp=10000 AND qc_pass_rate_bp=10000)::int AS reliable
 FROM app.reliability_metric JOIN app.artisan USING (artisan_id)
 WHERE is_synthetic AND pieces_in_window>0 AND window_start=$1 AND window_end=$2`,
    [month.start, month.end],
  );
  const [row] = rows;
  if (!row) throw new Error('ARTISAN.NO_FIGURES');
  return row;
}
