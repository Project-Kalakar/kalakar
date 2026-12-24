import type { Personal } from '@kalakar/privacy';
import { keepNote } from './return-note.js';
import { writeAudit } from '@kalakar/audit';
import type {
  OrderView,
  ReturnClaim,
  ReturnQueue,
  ReturnQueueItem,
  ReturnView,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { ReturnReceived, ReturnRequested, rfc3339 } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Caller } from '@kalakar/permissions';
import { OrderError } from '../domain/errors.js';
import { buyerOf } from './addresses.js';
import { orderView } from './checkout.js';
import { FORM, SERVICE, TOPIC, nowOf, type OrderDeps } from './deps.js';
import { timeline } from './timeline.js';

type Reader = Pick<Tx, 'query'>;

/** F-14's seven days, a constant: it is also the payout's delay (DM-12 §09). */
const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const CLAIMS: readonly ReturnClaim[] = [
  'RET.DAMAGED_IN_TRANSIT',
  'RET.MISDESCRIBED',
  'RET.NATURAL_VARIATION',
  'RET.CHANGED_MIND',
];
/** Natural variation is the proof of handwork, and a changed mind is no defect: never approved. */
const APPROVABLE: ReadonlySet<ReturnClaim> = new Set([
  'RET.DAMAGED_IN_TRANSIT',
  'RET.MISDESCRIBED',
]);

interface ReturnRow {
  return_request_id: string;
  order_id: string;
  order_ref: string;
  piece_id: string;
  claim_reason_code: ReturnClaim;
  state: ReturnView['state'];
  requested_at: Date;
  decided_at: Date | null;
  decision_reasoning: string | null;
  received_at: Date | null;
  inspection_outcome: 'claim_confirmed' | 'claim_not_confirmed' | null;
  is_synthetic: boolean;
}

const COLUMNS = `r.return_request_id, r.order_id, o.order_ref, a.piece_id, r.claim_reason_code, r.state,
  r.requested_at, r.decided_at, r.decision_reasoning, r.received_at, r.inspection_outcome,
  o.is_synthetic`;
const FROM = `app.return_request r JOIN app.customer_order o USING (order_id)
  JOIN app.allocation a USING (allocation_id)`;

const viewOf = (row: ReturnRow): ReturnView => ({
  request: row.return_request_id,
  piece: toDisplayId('piece', row.piece_id as Id<'piece'>),
  claim: row.claim_reason_code,
  state: row.state,
  requestedAt: row.requested_at,
  decidedAt: row.decided_at,
  reasoning: row.decision_reasoning,
  receivedAt: row.received_at,
  outcome: row.inspection_outcome,
});

interface QueueRow extends ReturnRow {
  has_note: boolean;
  delivered_at: Date;
}

/** What each queue holds, and the permission that opens it (decision 0103). */
const QUEUES: Record<
  ReturnQueue,
  { readonly state: string; readonly permission: 'order.view' | 'hub.intake' }
> = {
  to_decide: { state: 'requested', permission: 'order.view' },
  to_receive: { state: 'approved', permission: 'hub.intake' },
};
/** A queue is a page of work, not a report: the oldest this many. */
const QUEUE_MOST = 200;

/**
 * The returns a person works on, oldest first (decision 0103): those asked, to decide; those
 * approved, for the hub to receive. Nothing of the buyer but the order's reference.
 */
export async function returnQueue(
  deps: OrderDeps,
  caller: Caller,
  which: ReturnQueue,
): Promise<readonly ReturnQueueItem[]> {
  const queue = QUEUES[which] as (typeof QUEUES)[ReturnQueue] | undefined;
  if (queue === undefined) throw new OrderError('ORDER.BAD_REQUEST');
  const { context } = await authorise(deps.access(), { caller, permission: queue.permission });
  const { rows } = await deps.pool.query<QueueRow>(
    `SELECT ${COLUMNS}, r.delivered_at,r.buyer_note_token IS NOT NULL AS has_note FROM ${FROM}
      WHERE r.state = $1 AND o.is_synthetic = $2
      ORDER BY r.requested_at, r.return_request_id
      LIMIT ${QUEUE_MOST.toString()}`,
    [queue.state, context.isSynthetic],
  );
  return rows.map((row) => ({
    ...viewOf(row),
    hasNote: row.has_note,
    order: row.order_ref,
    deliveredAt: row.delivered_at,
    windowEndsAt: new Date(row.delivered_at.getTime() + WINDOW_MS),
    approvable: APPROVABLE.has(row.claim_reason_code),
    isSynthetic: row.is_synthetic,
  }));
}

export async function returnsOf(db: Reader, orderId: string): Promise<readonly ReturnView[]> {
  const { rows } = await db.query<ReturnRow>(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE r.order_id = $1 ORDER BY r.requested_at, r.return_request_id`,
    [orderId],
  );
  return rows.map(viewOf);
}

async function returnRow(
  db: Reader,
  id: string,
  synthetic: boolean,
  lock = false,
): Promise<ReturnRow | undefined> {
  if (!isUuidV7(id)) return undefined;
  const { rows } = await db.query<ReturnRow>(
    `SELECT ${COLUMNS} FROM ${FROM} WHERE r.return_request_id = $1 AND o.is_synthetic = $2${lock ? ' FOR UPDATE OF r' : ''}`,
    [id, synthetic],
  );
  return rows[0];
}

/**
 * A buyer asks to return one object (F-14, DM-12 §09; task 3.12): their own order, a piece of it the
 * courier delivered, within seven days of that delivery. Any claim may be asked; only damage in
 * transit and misdescription can be approved.
 */
export async function requestReturn(
  deps: OrderDeps,
  caller: Caller,
  input: {
    readonly order: string;
    readonly piece: string;
    readonly claim: ReturnClaim;
    readonly note?: Personal;
  },
): Promise<OrderView> {
  if (
    !isDisplayId('order', input.order) ||
    !isDisplayId('piece', input.piece) ||
    !CLAIMS.includes(input.claim)
  ) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const { buyer, authority } = await buyerOf(deps, caller);
  const orderId = fromDisplayId('order', input.order);
  const id = newUuidV7(nowOf(deps));
  const note =
    input.note === undefined
      ? null
      : await keepNote(deps, id, input.order, buyer, authority, input.note);
  const at = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rows } = await tx.query<{
      order_ref: string;
      allocation_id: string;
      shipment_id: string;
      shipment_ref: string;
      delivered_at: Date;
      is_synthetic: boolean;
    }>(
      `SELECT o.order_ref, a.allocation_id, s.shipment_id, s.shipment_ref, s.delivered_at, o.is_synthetic
         FROM app.customer_order o
         JOIN app.allocation a USING (order_id)
         JOIN app.shipment_allocation sa ON sa.allocation_id = a.allocation_id
         JOIN app.shipment s ON s.shipment_id = sa.shipment_id
        WHERE o.order_id = $1 AND o.buyer_principal_id = $2 AND a.piece_id = $3 AND o.is_synthetic = $4
          AND a.state = 'confirmed' AND s.state = 'delivered'
        FOR UPDATE OF o`,
      [orderId, buyer, fromDisplayId('piece', input.piece), authority.context.isSynthetic],
    );
    const [found] = rows;
    if (found === undefined) throw new OrderError('ORDER.NOT_RETURNABLE');
    if (at.getTime() >= found.delivered_at.getTime() + WINDOW_MS) {
      throw new OrderError('ORDER.RETURN_WINDOW_OVER');
    }
    const { rowCount } = await tx.query(
      'SELECT 1 FROM app.return_request WHERE allocation_id = $1',
      [found.allocation_id],
    );
    if (rowCount !== 0) throw new OrderError('ORDER.RETURN_EXISTS');

    await tx.query(
      `INSERT INTO app.return_request (return_request_id, order_id, allocation_id, shipment_id,
         delivered_at, requested_at, claim_reason_code, state,buyer_note_token,buyer_note_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'requested',$8,$9)`,
      [
        id,
        orderId,
        found.allocation_id,
        found.shipment_id,
        found.delivered_at,
        at,
        input.claim,
        note?.token ?? null,
        note?.key ?? null,
      ],
    );
    await timeline(tx, {
      order: orderId,
      kind: 'return_requested',
      confidence: 'confirmed',
      at,
      expectedOn: null,
      source: id,
      shipment: found.shipment_id,
    });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      ReturnRequested.create({
        aggregateId: found.order_ref,
        context: {
          actor: caller.actor,
          correlationId: caller.correlationId,
          isSynthetic: found.is_synthetic,
        },
        occurredAt: at,
        payload: {
          return_request_id: id,
          piece_ref: input.piece,
          shipment_ref: found.shipment_ref,
          claim_reason_code: input.claim,
          requested_at: rfc3339(at),
        },
      }),
    );
  });
  return orderView(deps.pool, orderId);
}

const REASONING_MOST = 2_000;

/**
 * A person decides a return (F-14), with their reasoning kept as training data: approved only for
 * damage in transit or misdescription, declined for anything.
 */
export async function decideReturn(
  deps: OrderDeps,
  caller: Caller,
  input: { readonly request: string; readonly approve: boolean; readonly reasoning: string },
): Promise<ReturnView> {
  const reasoning = input.reasoning.trim();
  if (reasoning === '' || reasoning.length > REASONING_MOST) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const authority = await authorise(deps.access(), {
    caller,
    permission: input.approve ? 'order.return.approve' : 'order.return.reject',
  });
  const at = nowOf(deps);
  return transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const row = await returnRow(tx, input.request, authority.context.isSynthetic, true);
    if (row === undefined) throw new OrderError('ORDER.UNKNOWN_RETURN');
    if (row.state !== 'requested') throw new OrderError('ORDER.RETURN_DECIDED');
    if (input.approve && !APPROVABLE.has(row.claim_reason_code)) {
      throw new OrderError('ORDER.RETURN_NOT_APPROVABLE');
    }
    const state = input.approve ? 'approved' : 'declined';
    await tx.query(
      `UPDATE app.return_request SET state = $2, decided_at = $3, decided_by = $4,
              decision_reasoning = $5
        WHERE return_request_id = $1`,
      [row.return_request_id, state, at, caller.actor, reasoning],
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'return_request',
      entityId: row.return_request_id,
      action: 'decided',
      change: { kind: 'update', before: { state: 'requested' }, after: { state } },
    });
    const after = await returnRow(tx, row.return_request_id, authority.context.isSynthetic);
    if (after === undefined) throw new OrderError('ORDER.UNKNOWN_RETURN');
    return viewOf(after);
  });
}

/**
 * The object is back at the hub and inspected (DM-12 §09): the claim confirmed or not. A courier's
 * damage confirmed pays its maker in full regardless (F-14). The money goes back through a credit note
 * against the sale's invoice, which waits for the accountant's rates (decision 0100).
 */
export async function receiveReturn(
  deps: OrderDeps,
  caller: Caller,
  input: { readonly request: string; readonly confirmed: boolean },
): Promise<ReturnView> {
  const authority = await authorise(deps.access(), { caller, permission: 'hub.intake' });
  const at = nowOf(deps);
  return transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const row = await returnRow(tx, input.request, authority.context.isSynthetic, true);
    if (row === undefined) throw new OrderError('ORDER.UNKNOWN_RETURN');
    if (row.state !== 'approved') throw new OrderError('ORDER.RETURN_NOT_APPROVED');
    const outcome = input.confirmed ? 'claim_confirmed' : 'claim_not_confirmed';
    const paidInFull = input.confirmed && row.claim_reason_code === 'RET.DAMAGED_IN_TRANSIT';
    await tx.query(
      `UPDATE app.return_request SET state = 'received', received_at = $2, inspection_outcome = $3,
              artisan_paid_in_full = $4
        WHERE return_request_id = $1`,
      [row.return_request_id, at, outcome, paidInFull],
    );
    await timeline(tx, {
      order: row.order_id,
      kind: 'return_received',
      confidence: 'confirmed',
      at,
      expectedOn: null,
      source: row.return_request_id,
    });
    await writeOutbox(
      tx,
      FORM,
      TOPIC,
      ReturnReceived.create({
        aggregateId: row.order_ref,
        context: authority.context,
        occurredAt: at,
        payload: {
          return_request_id: row.return_request_id,
          piece_ref: toDisplayId('piece', row.piece_id as Id<'piece'>),
          claim_reason_code: row.claim_reason_code,
          inspection_outcome: outcome,
          artisan_paid_in_full: paidInFull,
          received_at: rfc3339(at),
        },
      }),
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'return_request',
      entityId: row.return_request_id,
      action: 'received',
      change: {
        kind: 'update',
        before: { state: 'approved', inspection_outcome: null },
        after: { state: 'received', inspection_outcome: outcome },
      },
    });
    const after = await returnRow(tx, row.return_request_id, authority.context.isSynthetic);
    if (after === undefined) throw new OrderError('ORDER.UNKNOWN_RETURN');
    return viewOf(after);
  });
}
