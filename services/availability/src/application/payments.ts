import type { AvailabilityPaymentsContract, LateCaptureOutcome } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PiecesReserved, ReservationConfirmed, actorSchema } from '@kalakar/events';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newId,
  newUuidV7,
  toDisplayId,
  type Id,
} from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { AvailabilityError } from '../domain/errors.js';
import { FORM, nowOf, type AvailabilityDeps } from './deps.js';
import {
  close,
  reservationById,
  reservationByRef,
  viewOf,
  type ReservationRow,
} from './reservations.js';

const CORRELATION = /^req_[0-9A-HJKMNP-TV-Z]+$/;

function entry(input: { readonly actor: string; readonly correlationId: string }): void {
  if (!actorSchema.safeParse(input.actor).success || !CORRELATION.test(input.correlationId)) {
    throw new AvailabilityError('AVAIL.BAD_ENTRY');
  }
}

const payOf = (ref: string): string => {
  if (!isDisplayId('pay', ref)) throw new AvailabilityError('AVAIL.BAD_ENTRY');
  return fromDisplayId('pay', ref);
};
const orderOf = (ref: string): string => {
  if (!isDisplayId('order', ref)) throw new AvailabilityError('AVAIL.BAD_ENTRY');
  return fromDisplayId('order', ref);
};

interface Paid {
  readonly reservation_id: string;
  readonly order_id: string | null;
  readonly capture_event_id: string | null;
  readonly rebind_of_reservation_id: string | null;
}

/** The reservations of a payment, oldest first, each row locked when asked. */
async function ofPayment(tx: Tx, intent: string, lock: boolean): Promise<ReservationRow[]> {
  const { rows } = await tx.query<{ reservation_id: string }>(
    `SELECT reservation_id FROM app.reservation WHERE payment_intent_id = $1
      ORDER BY reservation_id${lock ? ' FOR UPDATE' : ''}`,
    [intent],
  );
  return Promise.all(rows.map((one) => reservationById(tx, one.reservation_id)));
}

/** Each piece of a reservation steps its number once, and is named with it (DM-11 §10). */
async function step(tx: Tx, reservationId: string): Promise<{ piece_ref: string; seq: number }[]> {
  const { rows } = await tx.query<{ piece_ref: string; availability_event_seq: string }>(
    `UPDATE app.reservation_candidate c
        SET availability_event_seq = c.availability_event_seq + 1
       FROM app.reservation_piece rp
      WHERE rp.reservation_id = $1 AND rp.piece_id = c.piece_id
      RETURNING c.piece_ref, c.availability_event_seq`,
    [reservationId],
  );
  return rows
    .map((row) => ({ piece_ref: row.piece_ref, seq: Number(row.availability_event_seq) }))
    .toSorted((a, b) => (a.piece_ref < b.piece_ref ? -1 : 1));
}

async function paidRow(tx: Tx, id: string): Promise<Paid> {
  const { rows } = await tx.query<Paid>(
    `SELECT reservation_id, order_id, capture_event_id, rebind_of_reservation_id
       FROM app.reservation WHERE reservation_id = $1`,
    [id],
  );
  const [row] = rows;
  if (row === undefined) throw new AvailabilityError('AVAIL.UNKNOWN_RESERVATION');
  return row;
}

/** `ReservationConfirmed`: the order, the intent, the capture, and every piece's next number. */
async function toldConfirmed(
  tx: Tx,
  row: ReservationRow,
  input: {
    readonly paymentIntent: string;
    readonly order: string;
    readonly captureEventId: string;
  },
  context: {
    readonly actor: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
  at: Date,
): Promise<void> {
  const pieces = await step(tx, row.reservation_id);
  const paid = await paidRow(tx, row.reservation_id);
  await writeOutbox(
    tx,
    FORM,
    ReservationConfirmed.topic,
    ReservationConfirmed.create({
      aggregateId: row.reservation_ref,
      context,
      occurredAt: at,
      payload: {
        origin: row.origin,
        order_ref: input.order,
        payment_intent_ref: input.paymentIntent,
        capture_event_id: input.captureEventId,
        rebind_of_ref:
          paid.rebind_of_reservation_id === null
            ? null
            : toDisplayId('resv', paid.rebind_of_reservation_id as Id<'resv'>),
        substitutes_ref: null,
        pieces,
      },
    }),
  );
}

/**
 * SVC-08's half of a payment (DM-11 §07 to §09; decision 0097). Each command is ENG-01's, cites
 * the capture or failure it acts on, and asking again with it changes nothing.
 */
export function availabilityPayments(deps: AvailabilityDeps): AvailabilityPaymentsContract {
  const { pool } = deps;
  const views = (rows: readonly ReservationRow[]) =>
    Promise.all(rows.map((row) => viewOf(pool, row)));

  return {
    async forPayment(paymentIntent) {
      if (!isDisplayId('pay', paymentIntent)) return [];
      const rows = await transaction(pool, { isolation: 'READ COMMITTED' }, (tx) =>
        ofPayment(tx, fromDisplayId('pay', paymentIntent), false),
      );
      return views(rows);
    },

    async reservation(ref) {
      const row = await reservationByRef(pool, ref);
      return row === undefined ? null : viewOf(pool, row);
    },

    async confirmPayment(input) {
      entry(input);
      const intent = payOf(input.paymentIntent);
      const order = orderOf(input.order);
      if (!isUuidV7(input.captureEventId)) throw new AvailabilityError('AVAIL.BAD_ENTRY');
      const at = nowOf(deps);
      const rows = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const found = await ofPayment(tx, intent, true);
        if (found.length === 0) throw new AvailabilityError('AVAIL.UNKNOWN_RESERVATION');
        for (const row of found) {
          if (row.state !== 'payment_pending') continue;
          const paid = await paidRow(tx, row.reservation_id);
          if (paid.order_id !== order) throw new AvailabilityError('AVAIL.NOT_THE_HOLDER');
          await tx.query(
            `UPDATE app.reservation SET state = 'confirmed', confirmed_at = $2, capture_event_id = $3
              WHERE reservation_id = $1`,
            [row.reservation_id, at, input.captureEventId],
          );
          await toldConfirmed(
            tx,
            row,
            input,
            {
              actor: input.actor,
              correlationId: input.correlationId,
              isSynthetic: row.is_synthetic,
            },
            at,
          );
        }
        return ofPayment(tx, intent, false);
      });
      return views(rows);
    },

    async releasePayment(input) {
      entry(input);
      const intent = payOf(input.paymentIntent);
      const at = nowOf(deps);
      const rows = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        for (const row of await ofPayment(tx, intent, true)) {
          if (row.state !== 'payment_pending') continue;
          await close(
            tx,
            row,
            { to: 'released', reason: 'RESV.PAYMENT_FAILED', failure: input.failureClass },
            at,
            {
              actor: input.actor,
              correlationId: input.correlationId,
              isSynthetic: row.is_synthetic,
            },
          );
        }
        return ofPayment(tx, intent, false);
      });
      return views(rows);
    },

    async lateCapture(input) {
      entry(input);
      const intent = payOf(input.paymentIntent);
      const order = orderOf(input.order);
      if (!isUuidV7(input.captureEventId)) throw new AvailabilityError('AVAIL.BAD_ENTRY');
      const at = nowOf(deps);
      return transaction(
        pool,
        { isolation: 'SERIALIZABLE' },
        async (tx): Promise<LateCaptureOutcome> => {
          const originals = (await ofPayment(tx, intent, true)).filter(
            (row) => row.state === 'released' && row.origin !== 'late_capture_rebind',
          );
          if (originals.length === 0) return { kind: 'not_released' };
          const ids = originals.map((row) => row.reservation_id);
          // Resolved once (L10): the recorded outcome is the answer to a second capture event.
          const { rows: done } = await tx.query<{
            outcome: 'rebound' | 'refund_required';
            rebound_reservation_id: string | null;
            unavailable_piece_id: string | null;
          }>(
            `SELECT outcome, rebound_reservation_id, unavailable_piece_id FROM app.late_capture
            WHERE reservation_id = ANY($1::uuid[]) ORDER BY reservation_id`,
            [ids],
          );
          if (done.length > 0) {
            const taken = done.find((one) => one.unavailable_piece_id !== null);
            if (taken !== undefined && taken.unavailable_piece_id !== null) {
              return {
                kind: 'refund_required',
                takenPiece: toDisplayId('piece', taken.unavailable_piece_id as Id<'piece'>),
              };
            }
            const rebound = await Promise.all(
              done.map((one) => reservationById(tx, one.rebound_reservation_id ?? '')),
            );
            return {
              kind: 'rebound',
              reservations: await Promise.all(rebound.map((row) => viewOf(tx, row))),
            };
          }
          // Every piece of every original, locked in key order: DM-00 §22's deadlock defence.
          const { rows: pieces } = await tx.query<{
            reservation_id: string;
            piece_id: string;
            piece_ref: string;
            piece_state: string;
            is_lapsed: boolean;
            bound_reservation_id: string | null;
          }>(
            `SELECT rp.reservation_id, c.piece_id, c.piece_ref, c.piece_state, c.is_lapsed,
                  c.bound_reservation_id
             FROM app.reservation_piece rp
             JOIN app.reservation_candidate c ON c.piece_id = rp.piece_id
            WHERE rp.reservation_id = ANY($1::uuid[])
            ORDER BY c.piece_id FOR UPDATE OF c`,
            [ids],
          );
          const taken = pieces.find(
            (one) =>
              one.bound_reservation_id !== null || one.piece_state !== 'listed' || one.is_lapsed,
          );
          const resolvedBy = input.actor;
          if (taken !== undefined) {
            // All or nothing (DM-11 §08): none is re-bound, and every original records why.
            for (const original of originals) {
              await tx.query(
                `INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
                 payment_intent_id, capture_event_id, outcome, unavailable_piece_id, resolved_at,
                 resolved_by)
               VALUES ($1, $2, 'released', $3, $4, 'refund_required', $5, $6, $7)`,
                [
                  newUuidV7(at),
                  original.reservation_id,
                  intent,
                  input.captureEventId,
                  taken.piece_id,
                  at,
                  resolvedBy,
                ],
              );
            }
            return { kind: 'refund_required', takenPiece: taken.piece_ref };
          }
          const rebound: ReservationRow[] = [];
          for (const original of originals) {
            const own = pieces.filter((one) => one.reservation_id === original.reservation_id);
            const id = newId('resv', at);
            const ref = toDisplayId('resv', id);
            const context = {
              actor: input.actor,
              correlationId: input.correlationId,
              isSynthetic: original.is_synthetic,
            };
            await tx.query(
              `INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
               holder_cart_id, requested_piece_count, order_id, payment_intent_id, confirmed_at,
               capture_event_id, rebind_of_reservation_id, created_by, is_synthetic)
             VALUES ($1, $2, 'confirmed', 'late_capture_rebind', $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
              [
                id,
                ref,
                original.holder_cart_id,
                own.length,
                order,
                intent,
                at,
                input.captureEventId,
                original.reservation_id,
                input.actor,
                original.is_synthetic,
              ],
            );
            const reserved: { piece_ref: string; seq: number }[] = [];
            for (const piece of own) {
              const { rows: stepped } = await tx.query<{ availability_event_seq: string }>(
                `SELECT availability_event_seq + 1 AS availability_event_seq
                 FROM app.reservation_candidate WHERE piece_id = $1`,
                [piece.piece_id],
              );
              const seq = Number(stepped[0]?.availability_event_seq);
              await tx.query(
                `INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state,
                 reserved_seq) VALUES ($1, $2, 'confirmed', $3)`,
                [id, piece.piece_id, seq],
              );
              await tx.query(
                `UPDATE app.reservation_candidate
                  SET bound_reservation_id = $2, bound_reservation_state = 'confirmed',
                      availability_event_seq = $3
                WHERE piece_id = $1`,
                [piece.piece_id, id, seq],
              );
              reserved.push({ piece_ref: piece.piece_ref, seq });
            }
            // Born confirmed, so two events and two steps per piece: reserved, then confirmed.
            await writeOutbox(
              tx,
              FORM,
              PiecesReserved.topic,
              PiecesReserved.create({
                aggregateId: ref,
                context,
                occurredAt: at,
                payload: {
                  origin: 'late_capture_rebind',
                  holder_cart_id: original.holder_cart_id,
                  holder_corporate_order_ref: null,
                  sibling_set_ref: null,
                  hold_expires_at: null,
                  pieces: reserved,
                },
              }),
            );
            const row = await reservationById(tx, id);
            await toldConfirmed(tx, row, input, context, at);
            await tx.query(
              `INSERT INTO app.late_capture (late_capture_id, reservation_id, reservation_state,
               payment_intent_id, capture_event_id, outcome, rebound_reservation_id, resolved_at,
               resolved_by)
             VALUES ($1, $2, 'released', $3, $4, 'rebound', $5, $6, $7)`,
              [
                newUuidV7(at),
                original.reservation_id,
                intent,
                input.captureEventId,
                id,
                at,
                resolvedBy,
              ],
            );
            rebound.push(row);
          }
          return {
            kind: 'rebound',
            reservations: await Promise.all(rebound.map((row) => viewOf(tx, row))),
          };
        },
      );
    },

    async releaseOrder(input) {
      entry(input);
      const order = orderOf(input.order);
      const at = nowOf(deps);
      const rows = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows: found } = await tx.query<{ reservation_id: string }>(
          `SELECT reservation_id FROM app.reservation WHERE order_id = $1
            ORDER BY reservation_id FOR UPDATE`,
          [order],
        );
        const out: ReservationRow[] = [];
        for (const { reservation_id: id } of found) {
          const row = await reservationById(tx, id);
          if (row.state === 'confirmed') {
            out.push(
              await close(tx, row, { to: 'released', reason: 'RESV.ORDER_CANCELLED' }, at, {
                actor: input.actor,
                correlationId: input.correlationId,
                isSynthetic: row.is_synthetic,
              }),
            );
          } else {
            out.push(row);
          }
        }
        return out;
      });
      return views(rows);
    },
  };
}
