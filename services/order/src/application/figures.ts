import type { BusinessMonth, OrderFigures } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';

// A paid order placed in the month contributes once, including split deliveries and reships.
export async function orderFigures(
  pool: Pool,
  synthetic: boolean,
  month: BusinessMonth,
): Promise<OrderFigures> {
  const { rows } = await pool.query<Omit<OrderFigures, 'totalMinor'> & { total: string }>(
    `
 SELECT count(*)::int AS paid, coalesce(sum(o.payable_minor),0)::text AS total,
 count(o.delivered_at)::int AS delivered,
 count(*) FILTER (WHERE o.delivered_at IS NOT NULL AND EXISTS
   (SELECT 1 FROM app.return_request r WHERE r.order_id=o.order_id AND r.received_at IS NOT NULL))::int AS returned,
 count(s.first_dispatch)::int AS dispatched,
 round(avg(extract(epoch from (s.first_dispatch - o.placed_at)))/86400,2)::text AS days
 FROM app.customer_order o
 CROSS JOIN LATERAL (SELECT min(dispatched_at) AS first_dispatch FROM app.shipment WHERE order_id=o.order_id) s
 WHERE o.is_synthetic=$1 AND o.paid_at IS NOT NULL
 AND o.placed_at >= ($2::date::timestamp AT TIME ZONE 'Asia/Kolkata')
 AND o.placed_at < ($3::date::timestamp AT TIME ZONE 'Asia/Kolkata')`,
    [synthetic, month.start, month.end],
  );
  const [row] = rows;
  if (!row) throw new Error('ORDER.NO_FIGURES');
  const { total, ...counts } = row;
  return { ...counts, totalMinor: BigInt(total) };
}
