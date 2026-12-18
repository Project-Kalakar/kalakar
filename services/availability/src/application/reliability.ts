import type { Pool } from '@kalakar/db';
import { toDisplayId, type Id } from '@kalakar/ids';
export function makerConfirmation(pool: Pool) {
  return {
    async read(piece: string, paidAt: Date, receivedAt: Date) {
      const {
        rows: [row],
      } = await pool.query<{ artisan_id: string; confirmed_at: Date | null }>(
        `
 SELECT c.artisan_id,min(a.occurred_at) AS confirmed_at FROM app.reservation_candidate c
 LEFT JOIN app.availability_confirmation a ON a.piece_id=c.piece_id AND a.artisan_id=c.artisan_id
   AND a.occurred_at BETWEEN $2 AND $3
 WHERE c.piece_ref=$1 AND c.is_synthetic AND c.stock_posture='village_held'
 GROUP BY c.artisan_id`,
        [piece, paidAt, receivedAt],
      );
      return row === undefined
        ? null
        : {
            artisan: toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
            confirmedAt: row.confirmed_at,
          };
    },
  };
}
