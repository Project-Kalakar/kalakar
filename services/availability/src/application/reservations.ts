import type { ReservationView } from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import { ReservationExpired, ReservationReleased, type EventContext } from '@kalakar/events';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import type { Queryable } from '@kalakar/rules';
import { FORM } from './deps.js';

export interface ReservationRow {
  reservation_id: string;
  reservation_ref: string;
  state: ReservationView['state'];
  origin: ReservationView['origin'];
  holder_cart_id: string | null;
  hold_expires_at: Date | null;
  close_reason_code: string | null;
  order_id: string | null;
  payment_intent_id: string | null;
  is_synthetic: boolean;
}

const COLUMNS = `reservation_id, reservation_ref, state, origin, holder_cart_id, hold_expires_at,
  close_reason_code, order_id, payment_intent_id, is_synthetic`;

export async function viewOf(db: Queryable, row: ReservationRow): Promise<ReservationView> {
  const { rows } = await db.query<{ piece_ref: string }>(
    `SELECT c.piece_ref FROM app.reservation_piece rp
       JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
      WHERE rp.reservation_id = $1 ORDER BY rp.piece_id`,
    [row.reservation_id],
  );
  return {
    reservation: row.reservation_ref,
    state: row.state,
    origin: row.origin,
    cart: row.holder_cart_id,
    pieces: rows.map(({ piece_ref }) => piece_ref),
    holdExpiresAt: row.hold_expires_at,
    closeReason: row.close_reason_code,
    order: row.order_id === null ? null : toDisplayId('order', row.order_id as Id<'order'>),
    paymentIntent:
      row.payment_intent_id === null
        ? null
        : toDisplayId('pay', row.payment_intent_id as Id<'pay'>),
    isSynthetic: row.is_synthetic,
  };
}

/** A reservation by its display ID; `lock` holds its row until the transaction ends. */
export async function reservationByRef(
  db: Queryable,
  ref: string,
  lock = false,
): Promise<ReservationRow | undefined> {
  if (!isDisplayId('resv', ref)) return undefined;
  const { rows } = await db.query<ReservationRow>(
    `SELECT ${COLUMNS} FROM app.reservation WHERE reservation_id = $1${lock ? ' FOR UPDATE' : ''}`,
    [fromDisplayId('resv', ref)],
  );
  return rows[0];
}

export async function reservationById(db: Queryable, id: string): Promise<ReservationRow> {
  const { rows } = await db.query<ReservationRow>(
    `SELECT ${COLUMNS} FROM app.reservation WHERE reservation_id = $1`,
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new Error(`no reservation ${id}`);
  return row;
}

/** DM-04's classes that are a terminal answer: never `gateway_timeout`, which may have succeeded. */
export type TerminalFailure =
  'user_abandoned' | 'user_declined' | 'insufficient_funds' | 'gateway_error' | 'fraud_blocked';

type Ending =
  | { readonly to: 'expired'; readonly reason: 'RESV.HOLD_TTL' }
  | {
      readonly to: 'released';
      readonly reason:
        'RESV.CART_REMOVED' | 'RESV.PIECE_WITHDRAWN' | 'RESV.PIECE_LAPSED' | 'RESV.ORDER_CANCELLED';
    }
  | {
      readonly to: 'released';
      readonly reason: 'RESV.PAYMENT_FAILED' | 'RESV.PAYMENT_ABANDONED';
      /** The gateway's terminal answer, which a payment-side release must cite (DM-11 §07). */
      readonly failure: TerminalFailure;
    };

/**
 * Ends a reservation the only way DM-11 allows (§03): its pieces unbound first, each given its next
 * number, then the reservation closed with its reason, then the event that names every piece.
 */
export async function close(
  tx: Tx,
  row: ReservationRow,
  ending: Ending,
  at: Date,
  context: EventContext,
): Promise<ReservationRow> {
  const { rows: pieces } = await tx.query<{ piece_id: string }>(
    `SELECT c.piece_id FROM app.reservation_piece rp
       JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
      WHERE rp.reservation_id = $1 ORDER BY c.piece_id FOR UPDATE OF c`,
    [row.reservation_id],
  );
  const told: { piece_ref: string; seq: number }[] = [];
  for (const { piece_id } of pieces) {
    const { rows } = await tx.query<{ piece_ref: string; availability_event_seq: string }>(
      `UPDATE app.reservation_candidate
          SET bound_reservation_id = CASE WHEN bound_reservation_id = $2 THEN NULL
                                          ELSE bound_reservation_id END,
              bound_reservation_state = CASE WHEN bound_reservation_id = $2 THEN NULL
                                             ELSE bound_reservation_state END,
              availability_event_seq = availability_event_seq + 1
        WHERE piece_id = $1
        RETURNING piece_ref, availability_event_seq`,
      [piece_id, row.reservation_id],
    );
    const [piece] = rows;
    if (piece !== undefined) {
      told.push({ piece_ref: piece.piece_ref, seq: Number(piece.availability_event_seq) });
    }
  }
  const failure = 'failure' in ending ? ending.failure : null;
  const { rows: closed } = await tx.query<ReservationRow>(
    `UPDATE app.reservation
        SET state = $2, closed_at = $3, closed_from = state, close_reason_code = $4, closed_by = $5,
            payment_failure_class = $6
      WHERE reservation_id = $1
      RETURNING ${COLUMNS}`,
    [row.reservation_id, ending.to, at, ending.reason, context.actor, failure],
  );
  const shared = { aggregateId: row.reservation_ref, context, occurredAt: at };
  await writeOutbox(
    tx,
    FORM,
    ReservationExpired.topic,
    ending.to === 'expired'
      ? ReservationExpired.create({
          ...shared,
          payload: { reason_code: ending.reason, pieces: told },
        })
      : ReservationReleased.create({
          ...shared,
          payload: {
            reason_code: ending.reason,
            // Only an open reservation is closed.
            closed_from: row.state as 'held' | 'payment_pending' | 'confirmed',
            payment_failure_class: failure,
            pieces: told,
          },
        }),
  );
  const [after] = closed;
  if (after === undefined) throw new Error(`no reservation ${row.reservation_ref}`);
  return after;
}
