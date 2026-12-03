import type { Cluster } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';

export async function listClusters(pool: Pool): Promise<readonly Cluster[]> {
  const { rows } = await pool.query<Cluster>(
    `SELECT cluster_id AS id, cluster_code AS code, cluster_name AS name,
            state_code AS "stateCode", district, batch_weekday AS "batchWeekday", status,
            status_reason_code AS "statusReasonCode", opened_at::text AS "openedAt"
       FROM app.cluster ORDER BY cluster_code`,
  );
  return rows;
}
