import type { Pool } from '@kalakar/db';
import { fromDisplayId } from '@kalakar/ids';
export function originalDispatch(pool: Pool) {
  return {
    async read(piece: string, receivedAt: Date) {
      const { rows } = await pool.query<{ paidAt: Date; dispatchBy: string }>(
        `
 SELECT o.paid_at AS "paidAt",p.dispatch_by_date::text AS "dispatchBy"
 FROM app.allocation a JOIN app.customer_order o USING(order_id)
 JOIN app.order_promise p USING(order_id)
 WHERE a.piece_id=$1 AND o.is_synthetic AND o.paid_at <= $2 AND p.revision_no=1
 ORDER BY o.paid_at DESC,o.order_id LIMIT 1`,
        [fromDisplayId('piece', piece), receivedAt],
      );
      return rows[0] ?? null;
    },
  };
}
