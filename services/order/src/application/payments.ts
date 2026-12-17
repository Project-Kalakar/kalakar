import type {
  OrderCancelReason,
  OrderCommandsContract,
  OrderStateView,
  OrderView,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { OrderPaid, rfc3339, type EventContext } from '@kalakar/events';
import { fromDisplayId, isDisplayId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Caller } from '@kalakar/permissions';
import { OrderError } from '../domain/errors.js';
import { buyerOf } from './addresses.js';
import { cancelled } from './cancel.js';
import { orderView } from './checkout.js';
import { FORM, TOPIC, nowOf, type OrderDeps } from './deps.js';
import { parcelOfPiece, shipmentsAtPaid } from './shipments.js';
import { timeline } from './timeline.js';

type Reader = Pick<Tx, 'query'>;

interface OrderRow {
  order_id: string;
  order_ref: string;
  state: OrderStateView['state'];
  cart_id: string;
  buyer_principal_id: string;
  payable_minor: string;
  payment_intent_id: string | null;
  capture_event_id: string | null;
  is_synthetic: boolean;
}

interface AllocationRow {
  allocation_id: string;
  order_line_id: string;
  piece_id: string | null;
  reservation_id: string | null;
  state: OrderStateView['allocations'][number]['state'];
}

const ORDER_COLUMNS = `order_id, order_ref, state, cart_id, buyer_principal_id,
  payable_minor::text, payment_intent_id, capture_event_id, is_synthetic`;

async function orderRow(db: Reader, orderId: string, lock = false): Promise<OrderRow | undefined> {
  const { rows } = await db.query<OrderRow>(
    `SELECT ${ORDER_COLUMNS} FROM app.customer_order WHERE order_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [orderId],
  );
  return rows[0];
}

async function allocationsOf(db: Reader, orderId: string): Promise<AllocationRow[]> {
  const { rows } = await db.query<AllocationRow>(
    `SELECT allocation_id, order_line_id, piece_id, reservation_id, state FROM app.allocation
      WHERE order_id = $1 ORDER BY allocation_id`,
    [orderId],
  );
  return rows;
}

const pay = (id: string | null) => (id === null ? null : toDisplayId('pay', id as Id<'pay'>));

async function stateView(db: Reader, row: OrderRow): Promise<OrderStateView> {
  return {
    order: row.order_ref,
    state: row.state,
    paymentIntent: pay(row.payment_intent_id),
    allocations: (await allocationsOf(db, row.order_id)).map((one) => ({
      allocationId: one.allocation_id,
      piece: one.piece_id === null ? null : toDisplayId('piece', one.piece_id as Id<'piece'>),
      reservation:
        one.reservation_id === null ? null : toDisplayId('resv', one.reservation_id as Id<'resv'>),
      state: one.state,
    })),
    isSynthetic: row.is_synthetic,
  };
}

/**
 * Paid means paid for things that exist (DM-12 §04, DM-11 §09): the capture recorded and every line
 * holding a confirmed object, none still awaiting. Whichever of the capture and the confirmations
 * arrives last makes it so; `OrderPaid` is told once.
 */
export async function paidIfReady(
  tx: Tx,
  orderId: string,
  at: Date,
  context: Pick<EventContext, 'actor' | 'correlationId'>,
) {
  const row = await orderRow(tx, orderId, true);
  if (row?.state !== 'placed' || row.capture_event_id === null || row.payment_intent_id === null) {
    return;
  }
  const { rows } = await tx.query<{ waiting: string; bare: string }>(
    `SELECT (SELECT count(*) FROM app.allocation
              WHERE order_id = $1 AND state = 'awaiting_confirmation')::text AS waiting,
            (SELECT count(*) FROM app.order_line l
              WHERE l.order_id = $1 AND NOT EXISTS (
                SELECT 1 FROM app.allocation a
                 WHERE a.order_line_id = l.order_line_id AND a.state = 'confirmed'))::text AS bare`,
    [orderId],
  );
  if (rows[0]?.waiting !== '0' || rows[0].bare !== '0') return;
  await tx.query(`UPDATE app.customer_order SET state = 'paid', paid_at = $2 WHERE order_id = $1`, [
    orderId,
    at,
  ]);
  await shipmentsAtPaid(tx, orderId, at);
  await timeline(tx, {
    order: orderId,
    kind: 'payment_confirmed',
    confidence: 'confirmed',
    at,
    expectedOn: null,
    source: row.capture_event_id,
  });
  const { rows: confirmed } = await tx.query<{
    allocation_id: string;
    line_no: number;
    reservation_id: string;
    piece_id: string;
  }>(
    `SELECT a.allocation_id, l.line_no, a.reservation_id, a.piece_id
       FROM app.allocation a JOIN app.order_line l USING (order_line_id)
      WHERE a.order_id = $1 AND a.state = 'confirmed' ORDER BY l.line_no, a.allocation_id`,
    [orderId],
  );
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    OrderPaid.create({
      aggregateId: row.order_ref,
      context: { ...context, isSynthetic: row.is_synthetic },
      occurredAt: at,
      payload: {
        payment_intent_ref: pay(row.payment_intent_id) ?? '',
        capture_event_id: row.capture_event_id,
        paid_at: rfc3339(at),
        payable_minor: row.payable_minor,
        currency_code: 'INR',
        allocations: confirmed.map((one) => ({
          allocation_id: one.allocation_id,
          line_no: one.line_no,
          reservation_ref: toDisplayId('resv', one.reservation_id as Id<'resv'>),
          piece_ref: toDisplayId('piece', one.piece_id as Id<'piece'>),
        })),
      },
    }),
  );
}

async function ownOrder(deps: OrderDeps, caller: Caller, ref: string): Promise<OrderRow> {
  if (!isDisplayId('order', ref)) throw new OrderError('ORDER.UNKNOWN_ORDER');
  const { buyer } = await buyerOf(deps, caller);
  const row = await orderRow(deps.pool, fromDisplayId('order', ref));
  if (row?.buyer_principal_id !== buyer) throw new OrderError('ORDER.UNKNOWN_ORDER');
  return row;
}

/** SVC-08's and SVC-10's refusals a buyer can cause, in Order's words. */
async function asOrder<T>(attempt: Promise<T>): Promise<T> {
  try {
    return await attempt;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'AVAIL.HOLD_EXPIRED' || code === 'AVAIL.NOT_HELD') {
      throw new OrderError('ORDER.HOLD_ENDED');
    }
    if (code === 'PAYMENT.GATEWAY_UNAVAILABLE' || code === 'PAYMENT.GATEWAY_OFF') {
      throw new OrderError('ORDER.PAYMENT_UNAVAILABLE');
    }
    if (code === 'PAYMENT.STILL_PAYING') throw new OrderError('ORDER.STILL_PAYING');
    throw error;
  }
}

/**
 * Payment begins (DM-11 §07, D-29; decision 0097). The intent first, then every hold moved to
 * payment, revalidated: a hold already ended refuses the whole order, before any is moved, so no
 * object of it waits on a payment that cannot cover the rest. Asking again gives the same page.
 */
export async function payOrder(
  deps: OrderDeps,
  caller: Caller,
  ref: string,
): Promise<{ order: OrderView; url: string }> {
  const row = await ownOrder(deps, caller, ref);
  if (row.state !== 'placed') throw new OrderError('ORDER.NOT_PAYABLE');
  // A payment that failed is not tried again on its order: a new try is a new order (decision 0097).
  const tried = pay(row.payment_intent_id);
  if (tried !== null) {
    const intent = await deps.payments().view(tried);
    if (intent !== null && !['created', 'pending'].includes(intent.state)) {
      throw new OrderError('ORDER.NOT_PAYABLE');
    }
  }
  const allocations = (await allocationsOf(deps.pool, row.order_id)).filter(
    (one) => one.state === 'awaiting_confirmation',
  );
  const holds = await Promise.all(
    allocations.map((one) =>
      deps
        .availability()
        .reservation(toDisplayId('resv', (one.reservation_id ?? '') as Id<'resv'>)),
    ),
  );
  const at = nowOf(deps);
  for (const hold of holds) {
    const ended =
      hold === null ||
      (hold.state === 'held' && (hold.holdExpiresAt === null || hold.holdExpiresAt <= at)) ||
      (hold.state !== 'held' && hold.state !== 'payment_pending');
    if (ended) throw new OrderError('ORDER.HOLD_ENDED');
  }
  const { view, handoff } = await asOrder(
    deps.payments().open({
      order: row.order_ref,
      amountMinor: BigInt(row.payable_minor),
      actor: caller.actor,
      correlationId: caller.correlationId,
      isSynthetic: row.is_synthetic,
    }),
  );
  for (const hold of holds) {
    if (hold?.state !== 'held') continue;
    await asOrder(
      deps.availability().beginPayment({
        reservation: hold.reservation,
        cart: row.cart_id,
        order: row.order_ref,
        paymentIntent: view.intent,
        actor: caller.actor,
        correlationId: caller.correlationId,
      }),
    );
  }
  await deps.pool.query(
    `UPDATE app.customer_order SET payment_intent_id = $2
      WHERE order_id = $1 AND payment_intent_id IS NULL`,
    [row.order_id, fromDisplayId('pay', view.intent)],
  );
  return { order: await orderView(deps.pool, row.order_id), url: handoff.url };
}

/** The buyer closed the gateway's window; SVC-10 asks the gateway before anything is given up. */
export async function abandonPayment(
  deps: OrderDeps,
  caller: Caller,
  ref: string,
): Promise<OrderView> {
  const row = await ownOrder(deps, caller, ref);
  const intent = pay(row.payment_intent_id);
  if (row.state === 'placed' && intent !== null) {
    await asOrder(
      deps.payments().abandon({
        intent,
        actor: caller.actor,
        correlationId: caller.correlationId,
      }),
    );
  }
  return orderView(deps.pool, row.order_id);
}

const COMMAND_ACTOR = /^(user_[0-7][0-9A-HJKMNP-TV-Z]{25}|system:[a-z_]+\.[a-z_]+)$/;
const CORRELATION = /^req_[0-9A-HJKMNP-TV-Z]+$/;

function commanded(input: {
  readonly order: string;
  readonly actor: string;
  readonly correlationId: string;
}) {
  if (
    !isDisplayId('order', input.order) ||
    !COMMAND_ACTOR.test(input.actor) ||
    !CORRELATION.test(input.correlationId)
  ) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  return fromDisplayId('order', input.order);
}

const CANCELLABLE: Readonly<Record<OrderCancelReason, readonly OrderStateView['state'][]>> = {
  'ORDER.PAYMENT_FAILED': ['placed'],
  'ORDER.LATE_CAPTURE_REFUND': ['placed'],
  'ORDER.CUSTOMER_CANCELLED': ['paid'],
  'ORDER.QC_FULL_REFUND': ['fulfilling', 'paid'],
  'ORDER.NOT_RECONCILED_REFUND': ['fulfilling', 'paid'],
  'ORDER.COMMISSION_OVERRUN_REFUND': ['fulfilling', 'paid'],
};

/** SVC-09's commands for ENG-01 (DM-11 §09; decision 0097). */
export function orderCommands(deps: OrderDeps): OrderCommandsContract {
  const { pool } = deps;
  return {
    async state(ref) {
      if (!isDisplayId('order', ref)) return null;
      const row = await orderRow(pool, fromDisplayId('order', ref));
      return row === undefined ? null : stateView(pool, row);
    },

    async paymentFailed(input) {
      const orderId = commanded(input);
      const at = nowOf(deps);
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await orderRow(tx, orderId, true);
        if (row === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        if (row.state !== 'placed') return stateView(tx, row);
        // The cart intact (blueprint §11): the pieces back in the buyer's bag, to hold again. The
        // objects stay with the order, which a late capture may still pay (decision 0097); a new
        // checkout of the same pieces cancels it.
        const { rows: active } = await tx.query<{ cart_id: string }>(
          `SELECT cart_id FROM app.cart WHERE owner_principal_id = $1 AND status = 'active'`,
          [row.buyer_principal_id],
        );
        let cart = active[0]?.cart_id;
        if (cart === undefined) {
          cart = newUuidV7(at);
          await tx.query(
            `INSERT INTO app.cart (cart_id, owner_principal_id, created_at) VALUES ($1, $2, $3)`,
            [cart, row.buyer_principal_id, at],
          );
        }
        const { rows: lines } = await tx.query<{ listing_id: string; piece_id: string }>(
          `SELECT listing_id, piece_id FROM app.order_line
            WHERE order_id = $1 AND line_kind = 'piece' ORDER BY line_no`,
          [orderId],
        );
        for (const line of lines) {
          await tx.query(
            `INSERT INTO app.cart_line (cart_line_id, cart_id, line_kind, listing_id, piece_id,
               requested_quantity, added_at)
             VALUES ($1, $2, 'piece', $3, $4, 1, $5) ON CONFLICT (cart_id, piece_id) DO NOTHING`,
            [newUuidV7(at), cart, line.listing_id, line.piece_id, at],
          );
        }
        return stateView(tx, row);
      });
    },

    async startFulfilment(input) {
      const orderId = commanded(input);
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await orderRow(tx, orderId, true);
        if (row === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        if (row.state === 'paid') {
          await tx.query(`UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = $1`, [
            orderId,
          ]);
        }
        const after = await orderRow(tx, orderId);
        if (after === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        return stateView(tx, after);
      });
    },

    async releaseObject(input) {
      const orderId = commanded(input);
      if (!isDisplayId('piece', input.piece) || !/^ALLOC\.[A-Z_]+$/.test(input.reason)) {
        throw new OrderError('ORDER.BAD_REQUEST');
      }
      const at = nowOf(deps);
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await orderRow(tx, orderId, true);
        if (row === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        const { rows } = await tx.query<{ allocation_id: string }>(
          `UPDATE app.allocation SET state = 'released', closed_at = $3, close_reason_code = $4
            WHERE order_id = $1 AND piece_id = $2 AND state = 'confirmed'
            RETURNING allocation_id`,
          [orderId, fromDisplayId('piece', input.piece), at, input.reason],
        );
        // Its parcel, not yet sent, will not be: nothing of it can reach the buyer.
        for (const { allocation_id: id } of rows) {
          await tx.query(
            `UPDATE app.shipment SET state = 'cancelled', closed_reason_code = 'SHIP.OBJECT_RELEASED'
              WHERE state = 'preparing' AND shipment_id IN (
                SELECT shipment_id FROM app.shipment_allocation WHERE allocation_id = $1)`,
            [id],
          );
        }
        return stateView(tx, row);
      });
    },

    parcelOf: (piece) =>
      isDisplayId('piece', piece)
        ? parcelOfPiece(pool, fromDisplayId('piece', piece))
        : Promise.resolve(null),

    async cancel(input) {
      const orderId = commanded(input);
      const at = nowOf(deps);
      return transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const row = await orderRow(tx, orderId, true);
        if (row === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        if (row.state === 'cancelled') return stateView(tx, row);
        if (!CANCELLABLE[input.reason].includes(row.state)) {
          throw new OrderError('ORDER.NOT_CANCELLABLE');
        }
        await cancelled(tx, row, input, at);
        const after = await orderRow(tx, orderId);
        if (after === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
        return stateView(tx, after);
      });
    },
  };
}
