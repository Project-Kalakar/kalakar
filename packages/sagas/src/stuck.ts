import type { Pool } from '@kalakar/db';

/** Only active processes past a recorded deadline or with an unresolved exception. */
export async function stuckProcesses(pool: Pool, synthetic: boolean) {
  const { rows } = await pool.query<{
    saga: string;
    step: string;
    deadline: Date | null;
    exception: boolean;
  }>(
    `
 SELECT * FROM (
 SELECT s.saga_ref AS saga,s.current_step AS step,s.deadline_at AS deadline,
 EXISTS (SELECT 1 FROM app.exception_queue e WHERE e.saga_ref=s.saga_ref) AS exception
 FROM app.saga_instance s WHERE s.is_synthetic=$1 AND s.status IN ('running','awaiting','compensating')
 ) active WHERE deadline < statement_timestamp() OR exception ORDER BY deadline,saga`,
    [synthetic],
  );
  return rows;
}
