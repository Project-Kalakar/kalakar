import { transaction, type Pool, type Tx } from '@kalakar/db';
import { OrderClosed, OrderDelivered, rfc3339, type EventContext } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { FORM, TOPIC } from './deps.js';
import { timeline } from './timeline.js';

type Reader = Pick<Tx, 'query'>;

/** A shipment's states in the order they move (DM-12 §07): forward only, a step may be skipped. */
const RANK: Readonly<Record<string, number>> = { preparing: 0, dispatched: 1, in_transit: 2 };
const TERMINAL = new Set(['delivered', 'returned_to_origin', 'lost', 'cancelled']);

/**
 * At paid, one shipment for each confirmed object, to the order's one address (DM-12 §07; decision
 * 0099): the hub dispatches a piece at a time (DM-09's dispatch record is per piece), so each
 * travels, and is delivered and paid out, on its own.
 */
export async function shipmentsAtPaid(tx: Tx, orderId: string, at: Date): Promise<void> {
  const { rows } = await tx.query<{ allocation_id: string; address_id: string }>(
    `SELECT a.allocation_id, o.delivery_address_id AS address_id
       FROM app.allocation a JOIN app.customer_order o USING (order_id)
      WHERE a.order_id = $1 AND a.state = 'confirmed'
        AND NOT EXISTS (SELECT 1 FROM app.shipment_allocation sa
                         WHERE sa.allocation_id = a.allocation_id
                           AND sa.shipment_state NOT IN ('returned_to_origin', 'lost', 'cancelled'))
      ORDER BY a.allocation_id`,
    [orderId],
  );
  for (const row of rows) {
    const id = newId('shipment', at);
    await tx.query(
      `INSERT INTO app.shipment (shipment_id, shipment_ref, order_id, address_id, state)
       VALUES ($1, $2, $3, $4, 'preparing')`,
      [id, toDisplayId('shipment', id), orderId, row.address_id],
    );
    await tx.query(
      `INSERT INTO app.shipment_allocation (shipment_id, allocation_id, order_id, shipment_state)
       VALUES ($1, $2, $3, 'preparing')`,
      [id, row.allocation_id, orderId],
    );
  }
}

export interface ShipmentRow {
  shipment_id: string;
  shipment_ref: string;
  order_id: string;
  order_ref: string;
  order_state: string;
  state: string;
  dispatched_at: Date | null;
  is_synthetic: boolean;
}

const SHIPMENT_COLUMNS = `s.shipment_id, s.shipment_ref, s.order_id, o.order_ref, o.state AS order_state,
  s.state, s.dispatched_at, o.is_synthetic`;

/** The parcel a piece of a paid order travels in, while it can still reach the buyer. */
export async function shipmentOfPiece(
  db: Reader,
  pieceId: string,
  lock = false,
): Promise<ShipmentRow | undefined> {
  const { rows } = await db.query<ShipmentRow>(
    `SELECT ${SHIPMENT_COLUMNS}
       FROM app.allocation a
       JOIN app.shipment_allocation sa USING (allocation_id)
       JOIN app.shipment s ON s.shipment_id = sa.shipment_id
       JOIN app.customer_order o ON o.order_id = s.order_id
      WHERE a.piece_id = $1 AND a.state = 'confirmed'
        AND sa.shipment_state NOT IN ('returned_to_origin', 'lost', 'cancelled')
      ORDER BY s.created_at DESC LIMIT 1${lock ? ' FOR UPDATE OF s' : ''}`,
    [pieceId],
  );
  return rows[0];
}

export async function shipmentByRef(
  db: Reader,
  ref: string,
  lock = false,
): Promise<ShipmentRow | undefined> {
  const { rows } = await db.query<ShipmentRow>(
    `SELECT ${SHIPMENT_COLUMNS} FROM app.shipment s JOIN app.customer_order o USING (order_id)
      WHERE s.shipment_ref = $1${lock ? ' FOR UPDATE OF s' : ''}`,
    [ref],
  );
  return rows[0];
}

/**
 * Where a piece's parcel goes, for its label and its pick-up: the shipment, the order and the pincode
 * only, while it has not yet reached the courier's road.
 */
export async function parcelOfPiece(
  db: Pool,
  pieceId: string,
): Promise<{ shipment: string; order: string; pincode: string; isSynthetic: boolean } | null> {
  const { rows } = await db.query<{
    shipment_ref: string;
    order_ref: string;
    pincode: string;
    is_synthetic: boolean;
  }>(
    `SELECT s.shipment_ref, o.order_ref, ad.pincode, o.is_synthetic
       FROM app.allocation a
       JOIN app.shipment_allocation sa USING (allocation_id)
       JOIN app.shipment s ON s.shipment_id = sa.shipment_id
       JOIN app.customer_order o ON o.order_id = s.order_id
       JOIN app.address ad ON ad.address_id = s.address_id
      WHERE a.piece_id = $1 AND a.state = 'confirmed' AND s.state IN ('preparing', 'dispatched')
        AND o.state IN ('paid', 'fulfilling')
      ORDER BY s.created_at DESC LIMIT 1`,
    [pieceId],
  );
  const [row] = rows;
  return row === undefined
    ? null
    : {
        shipment: row.shipment_ref,
        order: row.order_ref,
        pincode: row.pincode,
        isSynthetic: row.is_synthetic,
      };
}

/**
 * Moves a shipment forward, never back (DM-12 §07): a late scan is the consumer's cue to skip, and
 * its fact still reaches the timeline. A dispatch time is set by the first fact that implies it.
 */
export async function moveShipment(
  tx: Tx,
  shipment: ShipmentRow,
  to: 'dispatched' | 'in_transit',
  at: Date,
  awb: string | null = null,
): Promise<boolean> {
  if (TERMINAL.has(shipment.state) || (RANK[shipment.state] ?? 0) >= (RANK[to] ?? 0)) return false;
  await tx.query(
    `UPDATE app.shipment SET state = $2, dispatched_at = COALESCE(dispatched_at, $3),
            courier_awb = COALESCE(courier_awb, $4)
      WHERE shipment_id = $1`,
    [shipment.shipment_id, to, at, awb],
  );
  return true;
}

/** An order whose every confirmed object is in a delivered shipment is delivered (DM-12 §04). */
async function deliveredIfAll(tx: Tx, orderId: string, at: Date): Promise<void> {
  const { rows } = await tx.query<{ state: string; left: string }>(
    `SELECT o.state,
            (SELECT count(*) FROM app.allocation a
              WHERE a.order_id = o.order_id AND a.state = 'confirmed'
                AND NOT EXISTS (SELECT 1 FROM app.shipment_allocation sa
                                 WHERE sa.allocation_id = a.allocation_id
                                   AND sa.shipment_state = 'delivered'))::text AS left
       FROM app.customer_order o WHERE o.order_id = $1 FOR UPDATE`,
    [orderId],
  );
  const [row] = rows;
  if (row?.left !== '0') return;
  if (row.state === 'paid') {
    await tx.query(`UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = $1`, [
      orderId,
    ]);
  }
  if (row.state === 'paid' || row.state === 'fulfilling') {
    await tx.query(
      `UPDATE app.customer_order SET state = 'delivered', delivered_at = $2 WHERE order_id = $1`,
      [orderId, at],
    );
  }
}

/**
 * The courier observed the delivery (DM-12 §07): the shipment cites the scan's event, the buyer is
 * told, and `OrderDelivered` starts revenue and each maker's seven days for this parcel's pieces
 * (D-31a). Its tax is 0 until the accountant's rates exist and an invoice splits it (decision 0099).
 */
export async function deliver(
  tx: Tx,
  shipment: ShipmentRow,
  evidence: string,
  at: Date,
  context: Pick<EventContext, 'actor' | 'correlationId'>,
): Promise<void> {
  if (TERMINAL.has(shipment.state)) return;
  await tx.query(
    `UPDATE app.shipment SET state = 'delivered', dispatched_at = COALESCE(dispatched_at, $2),
            delivered_at = $2, delivery_evidence_event_id = $3
      WHERE shipment_id = $1`,
    [shipment.shipment_id, at, evidence],
  );
  await timeline(tx, {
    order: shipment.order_id,
    kind: 'delivered',
    confidence: 'confirmed',
    at,
    expectedOn: null,
    source: evidence,
    from: 'courier_scan',
    shipment: shipment.shipment_id,
  });
  const { rows } = await tx.query<{ piece_id: string; gross: string }>(
    `SELECT a.piece_id, l.line_total_minor::text AS gross
       FROM app.shipment_allocation sa
       JOIN app.allocation a USING (allocation_id)
       JOIN app.order_line l ON l.order_line_id = a.order_line_id
      WHERE sa.shipment_id = $1 ORDER BY a.piece_id`,
    [shipment.shipment_id],
  );
  const gross = rows.reduce((sum, row) => sum + BigInt(row.gross), 0n).toString();
  await writeOutbox(
    tx,
    FORM,
    TOPIC,
    OrderDelivered.create({
      aggregateId: shipment.order_ref,
      context: { ...context, isSynthetic: shipment.is_synthetic },
      occurredAt: at,
      payload: {
        shipment_ref: shipment.shipment_ref,
        delivered_at: rfc3339(at),
        evidence_ref: evidence,
        piece_refs: rows.map((row) => toDisplayId('piece', row.piece_id as Id<'piece'>)),
        gross_minor: gross,
        tax_minor: '0',
        net_minor: gross,
        currency_code: 'INR',
      },
    }),
  );
  await deliveredIfAll(tx, shipment.order_id, at);
}

/** A parcel that will not reach the buyer: lost, back at the hub, or never sent. */
export async function endShipment(
  tx: Tx,
  shipment: ShipmentRow,
  to: 'lost' | 'returned_to_origin' | 'cancelled',
  reason: string,
  at: Date,
): Promise<void> {
  if (TERMINAL.has(shipment.state)) return;
  if (to === 'cancelled' && shipment.state !== 'preparing') return;
  // Lost or sent back means it left: the first such fact heard sets when (DM-12 S02).
  await tx.query(
    `UPDATE app.shipment SET state = $2, closed_reason_code = $3,
            dispatched_at = CASE WHEN $2 = 'cancelled' THEN dispatched_at
                                 ELSE COALESCE(dispatched_at, $4) END
      WHERE shipment_id = $1`,
    [shipment.shipment_id, to, reason, at],
  );
}

/** F-14's seven days (DM-12 §04): a delivered order with no return open closes, and says so. */
export async function closeOrders(pool: Pool, now: Date, actor: string): Promise<void> {
  const { rows } = await pool.query<{ order_id: string }>(
    `SELECT order_id FROM app.customer_order
      WHERE state = 'delivered' AND delivered_at + interval '7 days' <= $1
        AND NOT EXISTS (SELECT 1 FROM app.return_request r
                         WHERE r.order_id = customer_order.order_id
                           AND r.state IN ('requested', 'approved', 'received'))
      ORDER BY delivered_at LIMIT 200`,
    [now],
  );
  for (const { order_id: id } of rows) {
    // Each order alone: one refused (a return opened meanwhile) stops no other.
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const { rows: locked } = await tx.query<{
        order_ref: string;
        delivered_at: Date;
        is_synthetic: boolean;
        state: string;
      }>(
        `SELECT order_ref, delivered_at, is_synthetic, state FROM app.customer_order
          WHERE order_id = $1 FOR UPDATE`,
        [id],
      );
      const [order] = locked;
      if (order?.state !== 'delivered') return;
      await tx.query(
        `UPDATE app.customer_order SET state = 'closed', closed_at = $2 WHERE order_id = $1`,
        [id, now],
      );
      await writeOutbox(
        tx,
        FORM,
        TOPIC,
        OrderClosed.create({
          aggregateId: order.order_ref,
          context: {
            actor,
            correlationId: toDisplayId('req', newId('req', now)),
            isSynthetic: order.is_synthetic,
          },
          occurredAt: now,
          payload: { delivered_at: rfc3339(order.delivered_at), closed_at: rfc3339(now) },
        }),
      );
    }).catch(() => undefined);
  }
}

/** The vault may match a published closure to its buyer without receiving the address. */
export async function closureBuyer(pool: Pool, order: string, closedAt: Date, synthetic: boolean) {
  const {
    rows: [row],
  } = await pool.query<{ buyer_principal_id: Id<'user'> }>(
    `SELECT buyer_principal_id FROM app.customer_order WHERE order_ref=$1
   AND state='closed' AND closed_at=$2 AND is_synthetic=$3`,
    [order, closedAt, synthetic],
  );
  return row === undefined ? null : toDisplayId('user', row.buyer_principal_id);
}
