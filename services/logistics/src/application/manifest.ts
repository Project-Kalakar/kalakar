import type { ManifestContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, isUuidV7 } from '@kalakar/ids';
import type { BatchRow, LineRow } from './shared.js';

/** One line of a batch, for the hub's intake (DM-09 §03): read when it is needed, never copied. */
export function manifest(pool: Pool): ManifestContract {
  return {
    async line(batch, line) {
      if (!isDisplayId('batch', batch) || !isUuidV7(line)) return null;
      const { rows } = await pool.query<
        Pick<LineRow, 'piece_ref' | 'arrival_outcome'> & Pick<BatchRow, 'state'>
      >(
        `SELECT m.piece_ref, m.arrival_outcome, b.state
           FROM app.manifest_line m JOIN app.batch b USING (batch_id)
          WHERE m.manifest_line_id = $1 AND m.batch_id = $2`,
        [line, fromDisplayId('batch', batch)],
      );
      const [row] = rows;
      return row === undefined
        ? null
        : { piece: row.piece_ref, batchState: row.state, outcome: row.arrival_outcome };
    },
  };
}
