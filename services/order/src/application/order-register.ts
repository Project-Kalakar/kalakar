import {
  orderRegisterLookup,
  orderRegisterQuery,
  type OrderRegister,
  type RegisteredOrder,
  type PaymentIntentView,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { authorise, type Caller } from '@kalakar/permissions';
import { timelineOf } from './timeline.js';
import { OrderError } from '../domain/errors.js';
import type { OrderDeps } from './deps.js';

interface Summary {
  order_ref: string;
  placed_at: Date;
  payable_minor: string;
  state: RegisteredOrder['state'];
  pieces: number;
  is_synthetic: boolean;
  buyer_principal_id: string;
  payment_intent_id: string | null;
}
interface Header extends Summary {
  order_id: string;
  cancel_reason_code: string | null;
}

const columns = `o.order_ref,o.placed_at,o.payable_minor::text,o.state,o.is_synthetic,o.buyer_principal_id,o.payment_intent_id,
 (SELECT count(*)::int FROM app.order_line l WHERE l.order_id=o.order_id) AS pieces`;
function summary(row: Summary) {
  return {
    order: row.order_ref,
    placedAt: row.placed_at.toISOString(),
    payableMinor: row.payable_minor,
    state: row.state,
    pieces: row.pieces,
    isSynthetic: row.is_synthetic,
    buyer: toDisplayId('user', row.buyer_principal_id as Id<'user'>),
    hasPayment: row.payment_intent_id !== null,
  };
}
const unknown = () => new OrderError('ORDER.UNKNOWN_ORDER');

// Staff see only references and operational facts. Do not read address
// tokens, return explanations, staff reasoning, or free-form promise text.
async function detail(tx: Tx, ref: string, sample: boolean) {
  const {
    rows: [row],
  } = await tx.query<Header>(
    `SELECT ${columns},o.order_id,o.cancel_reason_code
   FROM app.customer_order o WHERE o.is_synthetic=$1 AND o.order_ref=$2`,
    [sample, ref],
  );
  if (!row) throw unknown();
  const id = [row.order_id];
  const { rows: lines } = await tx.query<{
    line_no: number;
    piece_id: string | null;
    listing_id: string | null;
    unit_price_minor: string;
  }>(
    `SELECT line_no,piece_id,listing_id,unit_price_minor::text FROM app.order_line WHERE order_id=$1 ORDER BY line_no`,
    id,
  );
  // Checkout currently emits one listed piece per line. A sibling set
  // or a future commission can have no piece ID. Never invent one or
  // expose a partial record as the whole order.
  if (
    lines.length === 0 ||
    lines.some((line) => line.piece_id === null || line.listing_id === null)
  )
    throw unknown();
  const {
    rows: [promise],
  } = await tx.query<RegisteredOrder['promise']>(
    `SELECT to_char(dispatch_by_date,'YYYY-MM-DD') AS "dispatchBy",
    to_char(delivery_earliest_date,'YYYY-MM-DD') AS "deliveryEarliest",
    to_char(delivery_latest_date,'YYYY-MM-DD') AS "deliveryLatest"
    FROM app.order_promise WHERE order_id=$1 ORDER BY revision_no DESC LIMIT 1`,
    id,
  );
  if (!promise) throw unknown();
  const timeline = await timelineOf(tx, row.order_id);
  const { rows: returns } = await tx.query<{
    piece_id: string;
    requested_at: Date;
    state: RegisteredOrder['returns'][number]['state'];
    claim: RegisteredOrder['returns'][number]['claim'];
  }>(
    `SELECT a.piece_id,r.state,r.claim_reason_code AS claim,r.requested_at
   FROM app.return_request r JOIN app.allocation a USING(allocation_id)
   WHERE r.order_id=$1 AND a.order_id=r.order_id ORDER BY r.requested_at,r.return_request_id`,
    id,
  );
  return {
    header: row,
    view: {
      ...summary(row),
      cancelReason: row.cancel_reason_code,
      lines: lines.map((l) => ({
        lineNo: l.line_no,
        piece: toDisplayId('piece', l.piece_id as Id<'piece'>),
        listing: toDisplayId('listing', l.listing_id as Id<'listing'>),
        unitPriceMinor: l.unit_price_minor,
      })),
      promise,
      timeline: timeline.map((t) => ({ ...t, occurredAt: t.occurredAt.toISOString() })),
      returns: returns.map((r) => ({
        piece: toDisplayId('piece', r.piece_id as Id<'piece'>),
        claim: r.claim,
        state: r.state,
        requestedAt: r.requested_at.toISOString(),
      })),
    },
  };
}

// Ask SVC-10 for its stored state after closing the Order snapshot.
// Never contact a gateway or infer receipt of money from an order state.
async function payment(deps: OrderDeps, row: Header): Promise<RegisteredOrder['payment']> {
  if (!row.payment_intent_id) return { kind: 'not_linked' };
  const intent = toDisplayId('pay', row.payment_intent_id as Id<'pay'>);
  let found: PaymentIntentView | null;
  try {
    found = await deps.payments().view(intent);
  } catch {
    return { kind: 'unavailable' };
  }
  if (
    found?.intent !== intent ||
    found.order !== row.order_ref ||
    found.isSynthetic !== row.is_synthetic ||
    found.amountMinor !== BigInt(row.payable_minor)
  )
    return { kind: 'unavailable' };
  return {
    kind: 'recorded',
    intent,
    state: found.state,
    gateway: found.gateway,
    capturedMinor: found.capturedMinor.toString(),
    refundedMinor: found.refundedMinor.toString(),
    capturedAt: found.capturedAt?.toISOString() ?? null,
  };
}

export function orderRegister(deps: OrderDeps): OrderRegister {
  const scope = async (caller: Caller) => {
    const { context } = await authorise(deps.access(), { caller, permission: 'order.view' });
    if (
      !isDisplayId('user', caller.actor) ||
      caller.onBehalfOf !== null ||
      context.actor !== caller.actor
    )
      throw unknown();
    return context.isSynthetic;
  };
  return {
    async page(caller, input) {
      const sample = await scope(caller);
      const parsed = orderRegisterQuery.safeParse(input);
      if (!parsed.success) throw new OrderError('ORDER.BAD_REQUEST');
      const { before, state } = parsed.data;
      // The cursor is the last visible order. Resolve its original timestamp
      // in PostgreSQL so tied times and sub-millisecond values survive paging.
      const { rows } = await deps.pool.query<Summary>(
        `SELECT ${columns} FROM app.customer_order o
       WHERE o.is_synthetic=$1 AND ($2::text IS NULL OR o.state=$2)
       AND ($3::text IS NULL OR (o.placed_at,o.order_id) < (
         SELECT prev.placed_at,prev.order_id FROM app.customer_order prev
         WHERE prev.is_synthetic=$1 AND prev.order_ref=$3))
       ORDER BY o.placed_at DESC,o.order_id DESC LIMIT 21`,
        [sample, state ?? null, before ?? null],
      );
      return {
        items: rows.slice(0, 20).map(summary),
        next: rows.length > 20 ? (rows[19]?.order_ref ?? null) : null,
      };
    },
    async read(caller, input) {
      const sample = await scope(caller);
      const parsed = orderRegisterLookup.safeParse(input);
      if (!parsed.success || !isDisplayId('order', parsed.data.order)) throw unknown();
      const { header, view } = await transaction(
        deps.pool,
        { isolation: 'REPEATABLE READ' },
        (tx) => detail(tx, parsed.data.order, sample),
      );
      return { ...view, payment: await payment(deps, header) };
    },
  };
}
