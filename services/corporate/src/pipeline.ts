import type { PipelineStage } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';

// Enquiries have no account link. Keep separate counts, never a sum of unique customers.
export async function pipeline(pool: Pool, synthetic: boolean): Promise<PipelineStage[]> {
  const { rows } = await pool.query<PipelineStage & Record<string, unknown>>(
    `
 SELECT 'enquiry' AS kind,'received' AS stage,count(*)::int AS count FROM app.gifting_enquiry WHERE is_synthetic=$1
 UNION ALL SELECT 'quote',state,count(*)::int FROM app.quote WHERE is_synthetic=$1 GROUP BY state
 UNION ALL SELECT 'order',state,count(*)::int FROM app.corporate_order WHERE is_synthetic=$1 GROUP BY state
 ORDER BY kind,stage`,
    [synthetic],
  );
  return rows;
}
