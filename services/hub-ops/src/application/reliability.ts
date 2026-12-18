import type { Pool } from '@kalakar/db';

export function firstInspections(pool: Pool) {
  return {
    async read(from: Date, until: Date) {
      const { rows } = await pool.query<{ piece: string; receivedAt: Date; passed: boolean }>(
        `
 SELECT i.piece_ref AS piece,i.received_at AS "receivedAt",q.verdict='passed' AS passed
 FROM app.qc_attempt q JOIN app.intake_record i USING (piece_id)
 WHERE q.attempt_no=1 AND q.inspected_at >= $1 AND q.inspected_at < $2
 ORDER BY q.piece_id`,
        [from, until],
      );
      return rows;
    },
  };
}
