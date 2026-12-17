import type { OrderView, ReservationView } from '@kalakar/contracts';
import { transaction, type Pool, type Tx } from '@kalakar/db';
import { OrderPlaced } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  newId,
  newUuidV7,
  toDisplayId,
  uuidV7Time,
  type Id,
  type Uuid,
} from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Caller } from '@kalakar/permissions';
import { OrderError } from '../domain/errors.js';
import { promiseText } from '../domain/promise-text.js';
import { addressOf, buyerOf } from './addresses.js';
import { linesOf } from './carts.js';
import { cancelled } from './cancel.js';
import { returnsOf } from './returns.js';
import { FORM, nowOf, TOPIC, type OrderDeps } from './deps.js';
import { timeline } from './timeline.js';

export { timeline } from './timeline.js';

async function reserving<T>(attempt: Promise<T>): Promise<T> {
  try {
    return await attempt;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'AVAIL.NOT_AVAILABLE' || code === 'AVAIL.UNKNOWN_PIECE') {
      throw new OrderError('ORDER.NOT_AVAILABLE');
    }
    throw error;
  }
}

const pieceRef = (id: string) => toDisplayId('piece', id as Id<'piece'>);

/**
 * The cart at one address, placed (DM-12 §04 to §06; decision 0093): each piece listed, priced from
 * SVC-03 again and held for this cart; ENG-04's checkout promise stored as revision 1, in the words
 * the buyer reads; one allocation per piece binding its reservation. The order is born placed; it is
 * paid only when Razorpay's capture and SVC-08's confirmation come (3.14 onward).
 */
export async function placeOrder(
  deps: OrderDeps,
  caller: Caller,
  input: { readonly address: string },
): Promise<OrderView> {
  const { buyer, isSynthetic } = await buyerOf(deps, caller);
  const destination = await addressOf(deps, buyer, input.address);
  const { rows: carts } = await deps.pool.query<{ cart_id: Uuid }>(
    `SELECT cart_id FROM app.cart WHERE owner_principal_id = $1 AND status = 'active'`,
    [buyer],
  );
  const cartId = carts[0]?.cart_id;
  if (cartId === undefined) throw new OrderError('ORDER.EMPTY_CART');
  const lines = await linesOf(deps.pool, cartId);
  if (lines.length === 0) throw new OrderError('ORDER.EMPTY_CART');

  // Still listed, still one of one, and priced: the price is SVC-03's now, never the cart's.
  for (const line of lines) {
    const listed = await deps.listings().publishedListing(line.listing_id);
    if (listed?.pieceId !== line.piece_id || listed.isSynthetic !== isSynthetic) {
      throw new OrderError('ORDER.NOT_LISTED', pieceRef(line.piece_id));
    }
  }
  const refs = lines.map((line) => pieceRef(line.piece_id));
  const priced = new Map(
    (await deps.pieces().pieces(refs, { includeSynthetic: isSynthetic })).map((p) => [p.piece, p]),
  );
  const prices = refs.map((ref) => {
    const minor = priced.get(ref)?.shopPriceMinor ?? null;
    if (minor === null) throw new OrderError('ORDER.NO_PRICE', ref);
    return BigInt(minor);
  });

  // Every piece held for this cart now; one whose hold ran out is asked for again.
  const held = new Map<string, ReservationView>();
  for (const hold of await deps.availability().heldFor(cartId)) {
    if (hold.state === 'held') for (const piece of hold.pieces) held.set(piece, hold);
  }
  for (const ref of refs) {
    if (held.has(ref)) continue;
    const hold = await reserving(
      deps.availability().reserve({
        cart: cartId,
        piece: ref,
        actor: caller.actor,
        correlationId: caller.correlationId,
        isSynthetic,
      }),
    );
    held.set(ref, hold);
  }

  const promise = await deps.promise().promise({
    pieces: refs,
    pincode: destination.pincode,
    context: { kind: 'checkout' },
    correlationId: caller.correlationId,
    isSynthetic,
  });
  if (promise.outcome !== 'promised' || promise.computation === null) {
    throw new OrderError('ORDER.UNSERVICEABLE');
  }
  const shown = promiseText(promise);

  const now = nowOf(deps);
  const orderId = newId('order', now);
  const order = toDisplayId('order', orderId);
  const total = prices.reduce((sum, price) => sum + price, 0n);
  const lineIds = lines.map(() => newUuidV7(now));
  const allocationIds = lines.map(() => newUuidV7(now));
  const promiseId = newUuidV7(now);

  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    // One checkout per cart: a second, racing, finds it closed and stops here.
    const { rowCount } = await tx.query(
      `UPDATE app.cart SET status = 'checked_out', closed_at = $2
        WHERE cart_id = $1 AND status = 'active'`,
      [cartId, now],
    );
    if (rowCount !== 1) throw new OrderError('ORDER.CART_CHANGED');
    if ((await linesOf(tx, cartId)).length !== lines.length) {
      throw new OrderError('ORDER.CART_CHANGED');
    }
    // A try again after a failed payment (decision 0097): the buyer's earlier order for these
    // pieces could not be paid, and they are held for this one now, so it is given up.
    const { rows: earlier } = await tx.query<{
      order_id: string;
      order_ref: string;
      is_synthetic: boolean;
    }>(
      `SELECT o.order_id, o.order_ref, o.is_synthetic FROM app.customer_order o
        WHERE o.buyer_principal_id = $1 AND o.state = 'placed'
          AND EXISTS (SELECT 1 FROM app.allocation a
                       WHERE a.order_id = o.order_id AND a.state = 'awaiting_confirmation'
                         AND a.piece_id = ANY($2::uuid[]))
        ORDER BY o.order_id FOR UPDATE`,
      [buyer, lines.map((line) => line.piece_id)],
    );
    for (const old of earlier) {
      await cancelled(
        tx,
        old,
        {
          reason: 'ORDER.PAYMENT_FAILED',
          refundOwed: false,
          actor: caller.actor,
          correlationId: caller.correlationId,
        },
        now,
      );
    }
    await tx.query(
      `INSERT INTO app.customer_order
         (order_id, order_ref, state, cart_id, buyer_principal_id, delivery_address_id,
          currency_code, items_total_minor, discount_minor, payable_minor, placed_at, is_synthetic)
       VALUES ($1, $2, 'placed', $3, $4, $5, 'INR', $6, 0, $6, $7, $8)`,
      [orderId, order, cartId, buyer, destination.address, total.toString(), now, isSynthetic],
    );
    for (const [i, line] of lines.entries()) {
      const price = (prices[i] ?? 0n).toString();
      const reservation = held.get(refs[i] ?? '')?.reservation ?? '';
      await tx.query(
        `INSERT INTO app.order_line (order_line_id, order_id, line_no, line_kind, listing_id,
           piece_id, quantity, unit_price_minor, line_total_minor)
         VALUES ($1, $2, $3, 'piece', $4, $5, 1, $6, $6)`,
        [lineIds[i], orderId, i + 1, line.listing_id, line.piece_id, price],
      );
      await tx.query(
        `INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id,
           reservation_id, state)
         VALUES ($1, $2, $3, $4, $5, 'awaiting_confirmation')`,
        [allocationIds[i], lineIds[i], orderId, line.piece_id, fromDisplayId('resv', reservation)],
      );
    }
    await tx.query(
      `INSERT INTO app.order_promise (order_promise_id, order_id, revision_no, dispatch_by_date,
         delivery_earliest_date, delivery_latest_date, slowest_piece_id, displayed_text,
         engine_rule_ref, serviceability_sync_id, computed_at, promise_computation_id,
         promise_confidence_bp)
       VALUES ($1, $2, 1, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        promiseId,
        orderId,
        promise.dispatchBy,
        promise.deliveryEarliest,
        promise.deliveryLatest,
        fromDisplayId('piece', promise.slowestPiece),
        shown,
        promise.rule,
        promise.sync,
        uuidV7Time(promise.computation as Uuid),
        promise.computation,
        promise.confidenceBp,
      ],
    );
    await timeline(tx, {
      order: orderId,
      kind: 'order_placed',
      confidence: 'confirmed',
      at: now,
      expectedOn: null,
      source: orderId,
    });
    await timeline(tx, {
      order: orderId,
      kind: 'expected_delivery',
      confidence: 'expected',
      at: now,
      expectedOn: promise.deliveryLatest,
      source: promiseId,
    });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      OrderPlaced.create({
        aggregateId: order,
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic },
        occurredAt: now,
        payload: {
          buyer_ref: caller.actor,
          currency_code: 'INR',
          items_total_minor: total.toString(),
          discount_minor: '0',
          payable_minor: total.toString(),
          lines: lines.map((line, i) => ({
            line_no: i + 1,
            line_kind: 'piece' as const,
            listing_ref: toDisplayId('listing', line.listing_id as Id<'listing'>),
            piece_ref: refs[i] ?? '',
            quantity: 1 as const,
            unit_price_minor: (prices[i] ?? 0n).toString(),
            line_total_minor: (prices[i] ?? 0n).toString(),
          })),
          allocations: lines.map((_line, i) => ({
            allocation_id: allocationIds[i] ?? '',
            line_no: i + 1,
            reservation_ref: held.get(refs[i] ?? '')?.reservation ?? '',
            piece_ref: refs[i] ?? '',
          })),
          promise: {
            revision_no: 1 as const,
            dispatch_by_date: promise.dispatchBy,
            delivery_earliest_date: promise.deliveryEarliest,
            delivery_latest_date: promise.deliveryLatest,
            engine_rule_ref: promise.rule,
            promise_computation_id: promise.computation ?? '',
            serviceability_sync_id: promise.sync,
            promise_confidence_bp: promise.confidenceBp,
          },
        },
      }),
    );
  });
  return orderView(deps.pool, orderId);
}

export async function orderView(db: Pool | Tx, orderId: string): Promise<OrderView> {
  const { rows } = await (db as Tx).query<{
    order_ref: string;
    state: OrderView['state'];
    placed_at: Date;
    payable_minor: string;
    cancel_reason_code: string | null;
    payment_intent_id: string | null;
    is_synthetic: boolean;
  }>(
    `SELECT order_ref, state, placed_at, payable_minor::text, cancel_reason_code,
            payment_intent_id, is_synthetic
       FROM app.customer_order WHERE order_id = $1`,
    [orderId],
  );
  const [order] = rows;
  if (order === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
  const { rows: lines } = await (db as Tx).query<{
    line_no: number;
    piece_id: string;
    listing_id: string;
    unit_price_minor: string;
  }>(
    `SELECT line_no, piece_id, listing_id, unit_price_minor::text FROM app.order_line
      WHERE order_id = $1 ORDER BY line_no`,
    [orderId],
  );
  const { rows: promises } = await (db as Tx).query<{
    dispatch_by: string;
    earliest: string;
    latest: string;
    displayed_text: string;
  }>(
    `SELECT to_char(dispatch_by_date, 'YYYY-MM-DD') AS dispatch_by,
            to_char(delivery_earliest_date, 'YYYY-MM-DD') AS earliest,
            to_char(delivery_latest_date, 'YYYY-MM-DD') AS latest, displayed_text
       FROM app.order_promise WHERE order_id = $1 ORDER BY revision_no DESC LIMIT 1`,
    [orderId],
  );
  const [promise] = promises;
  if (promise === undefined) throw new OrderError('ORDER.UNKNOWN_ORDER');
  const { rows: entries } = await (db as Tx).query<{
    entry_kind: string;
    timeline_source_confidence: 'confirmed' | 'reported' | 'expected';
    occurred_at: Date;
    expected_on: string | null;
  }>(
    `SELECT entry_kind, timeline_source_confidence, occurred_at,
            to_char(expected_on, 'YYYY-MM-DD') AS expected_on
       FROM app.timeline_entry WHERE order_id = $1 ORDER BY occurred_at, recorded_at, ctid`,
    [orderId],
  );
  return {
    order: order.order_ref,
    state: order.state,
    placedAt: order.placed_at,
    payableMinor: order.payable_minor,
    lines: lines.map((line) => ({
      lineNo: line.line_no,
      piece: pieceRef(line.piece_id),
      listing: toDisplayId('listing', line.listing_id as Id<'listing'>),
      unitPriceMinor: line.unit_price_minor,
    })),
    promise: {
      dispatchBy: promise.dispatch_by,
      deliveryEarliest: promise.earliest,
      deliveryLatest: promise.latest,
      displayedText: promise.displayed_text,
    },
    timeline: entries.map((entry) => ({
      kind: entry.entry_kind,
      confidence: entry.timeline_source_confidence,
      occurredAt: entry.occurred_at,
      expectedOn: entry.expected_on,
    })),
    cancelReason: order.cancel_reason_code,
    paymentIntent:
      order.payment_intent_id === null
        ? null
        : toDisplayId('pay', order.payment_intent_id as Id<'pay'>),
    returns: await returnsOf(db as Tx, orderId),
    isSynthetic: order.is_synthetic,
  };
}

/** The buyer's orders, newest first. */
export async function orders(deps: OrderDeps, caller: Caller): Promise<readonly OrderView[]> {
  const { buyer } = await buyerOf(deps, caller);
  const { rows } = await deps.pool.query<{ order_id: string }>(
    `SELECT order_id FROM app.customer_order WHERE buyer_principal_id = $1
      ORDER BY placed_at DESC, order_id DESC LIMIT 100`,
    [buyer],
  );
  return Promise.all(rows.map((row) => orderView(deps.pool, row.order_id)));
}

/** One of the buyer's own orders; anyone else's is not found. */
export async function order(deps: OrderDeps, caller: Caller, ref: string): Promise<OrderView> {
  if (!isDisplayId('order', ref)) throw new OrderError('ORDER.UNKNOWN_ORDER');
  const { buyer } = await buyerOf(deps, caller);
  const orderId = fromDisplayId('order', ref);
  const { rowCount } = await deps.pool.query(
    `SELECT 1 FROM app.customer_order WHERE order_id = $1 AND buyer_principal_id = $2`,
    [orderId, buyer],
  );
  if (rowCount !== 1) throw new OrderError('ORDER.UNKNOWN_ORDER');
  return orderView(deps.pool, orderId);
}
