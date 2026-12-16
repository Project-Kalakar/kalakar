import type { AvailabilityContract } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { PiecesReserved, actorSchema, rfc3339 } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, newId, toDisplayId } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { AvailabilityError } from '../domain/errors.js';
import { FORM, HOLD_MS, nowOf, type AvailabilityDeps } from './deps.js';
import { close, reservationById, reservationByRef, viewOf } from './reservations.js';

interface CandidateRow {
  piece_id: string;
  piece_ref: string;
  piece_state: string;
  is_lapsed: boolean;
  bound_reservation_id: string | null;
  availability_event_seq: string;
  is_synthetic: boolean;
}

const CORRELATION = /^req_[0-9A-HJKMNP-TV-Z]+$/;

function entry(actor: string, correlationId: string): void {
  if (!actorSchema.safeParse(actor).success || !CORRELATION.test(correlationId)) {
    throw new AvailabilityError('AVAIL.BAD_ENTRY');
  }
}

/**
 * SVC-08's desk (DM-11 §05 to §07; decision 0089). A hold is one piece for one cart (a one-of-one
 * listing; sibling sets are stage 5), made under SERIALIZABLE with the piece's row locked: two carts
 * asking at once get one hold and one truthful refusal, never a wait.
 */
export function availabilityDesk(deps: AvailabilityDeps): AvailabilityContract {
  const { pool } = deps;
  return {
    async available(pieces, view) {
      const ids = pieces.filter((one) => isDisplayId('piece', one));
      const { rows } = await pool.query<{ piece_ref: string }>(
        `SELECT piece_ref FROM app.reservation_candidate
          WHERE piece_ref = ANY($1::text[]) AND piece_state = 'listed' AND NOT is_lapsed
            AND bound_reservation_id IS NULL AND is_synthetic = $2`,
        [ids, view.synthetic],
      );
      const free = new Set(rows.map(({ piece_ref }) => piece_ref));
      return pieces.filter((one) => free.has(one));
    },

    async reserve({ cart, piece, actor, correlationId, isSynthetic }) {
      entry(actor, correlationId);
      if (!isUuidV7(cart) || !isDisplayId('piece', piece)) {
        throw new AvailabilityError('AVAIL.BAD_ENTRY');
      }
      const at = nowOf(deps);
      const row = await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
        const { rows } = await tx.query<CandidateRow>(
          `SELECT piece_id, piece_ref, piece_state, is_lapsed, bound_reservation_id,
                  availability_event_seq, is_synthetic
             FROM app.reservation_candidate WHERE piece_ref = $1 FOR UPDATE`,
          [piece],
        );
        const [candidate] = rows;
        // A piece of the other kind of account does not exist here.
        if (candidate?.is_synthetic !== isSynthetic) {
          throw new AvailabilityError('AVAIL.UNKNOWN_PIECE');
        }
        if (
          candidate.bound_reservation_id !== null ||
          candidate.piece_state !== 'listed' ||
          candidate.is_lapsed
        ) {
          throw new AvailabilityError('AVAIL.NOT_AVAILABLE');
        }
        const reservationId = newId('resv', at);
        const reservation = toDisplayId('resv', reservationId);
        const expires = new Date(at.getTime() + HOLD_MS);
        await tx.query(
          `INSERT INTO app.reservation (reservation_id, reservation_ref, state, origin,
             holder_cart_id, requested_piece_count, held_at, hold_expires_at, created_by,
             is_synthetic)
           VALUES ($1, $2, 'held', 'cart_hold', $3, 1, $4, $5, $6, $7)`,
          [reservationId, reservation, cart, at, expires, actor, isSynthetic],
        );
        const seq = Number(candidate.availability_event_seq) + 1;
        await tx.query(
          `INSERT INTO app.reservation_piece (reservation_id, piece_id, reservation_state,
             reserved_seq) VALUES ($1, $2, 'held', $3)`,
          [reservationId, candidate.piece_id, seq],
        );
        await tx.query(
          `UPDATE app.reservation_candidate
              SET bound_reservation_id = $2, bound_reservation_state = 'held',
                  availability_event_seq = $3
            WHERE piece_id = $1`,
          [candidate.piece_id, reservationId, seq],
        );
        await writeOutbox(
          tx,
          FORM,
          PiecesReserved.topic,
          PiecesReserved.create({
            aggregateId: reservation,
            context: { actor, correlationId, isSynthetic },
            occurredAt: at,
            payload: {
              origin: 'cart_hold',
              holder_cart_id: cart,
              holder_corporate_order_ref: null,
              sibling_set_ref: null,
              hold_expires_at: rfc3339(expires),
              pieces: [{ piece_ref: piece, seq }],
            },
          }),
        );
        return reservationById(tx, reservationId);
      });
      return viewOf(pool, row);
    },

    async beginPayment({ reservation, cart, order, paymentIntent, actor, correlationId }) {
      entry(actor, correlationId);
      if (!isDisplayId('order', order) || !isDisplayId('pay', paymentIntent)) {
        throw new AvailabilityError('AVAIL.BAD_ENTRY');
      }
      const at = nowOf(deps);
      const row = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const held = await reservationByRef(tx, reservation, true);
        if (held === undefined) throw new AvailabilityError('AVAIL.UNKNOWN_RESERVATION');
        if (held.holder_cart_id !== cart) throw new AvailabilityError('AVAIL.NOT_THE_HOLDER');
        if (held.state !== 'held') throw new AvailabilityError('AVAIL.NOT_HELD');
        // D-29's guard as arithmetic: payment begins strictly before the hold runs out.
        if (held.hold_expires_at === null || at >= held.hold_expires_at) {
          throw new AvailabilityError('AVAIL.HOLD_EXPIRED');
        }
        await tx.query(
          `UPDATE app.reservation
              SET state = 'payment_pending', order_id = $2, payment_intent_id = $3,
                  payment_initiated_at = $4
            WHERE reservation_id = $1`,
          [
            held.reservation_id,
            fromDisplayId('order', order),
            fromDisplayId('pay', paymentIntent),
            at,
          ],
        );
        return reservationById(tx, held.reservation_id);
      });
      return viewOf(pool, row);
    },

    async releaseFromCart({ reservation, cart, actor, correlationId }) {
      entry(actor, correlationId);
      const at = nowOf(deps);
      const row = await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const held = await reservationByRef(tx, reservation, true);
        if (held === undefined) throw new AvailabilityError('AVAIL.UNKNOWN_RESERVATION');
        if (held.holder_cart_id !== cart) throw new AvailabilityError('AVAIL.NOT_THE_HOLDER');
        if (held.state !== 'held') throw new AvailabilityError('AVAIL.NOT_HELD');
        return close(tx, held, { to: 'released', reason: 'RESV.CART_REMOVED' }, at, {
          actor,
          correlationId,
          isSynthetic: held.is_synthetic,
        });
      });
      return viewOf(pool, row);
    },

    async reservation(reservation) {
      const row = await reservationByRef(pool, reservation);
      return row === undefined ? null : viewOf(pool, row);
    },

    async heldFor(cart) {
      if (!isUuidV7(cart)) return [];
      const { rows } = await pool.query<{ reservation_id: string }>(
        // A hold past its fifteen minutes is not live, though the sweep may not have closed it yet.
        `SELECT reservation_id FROM app.reservation
          WHERE holder_cart_id = $1
            AND (state = 'payment_pending' OR (state = 'held' AND hold_expires_at > $2))
          ORDER BY reservation_id`,
        [cart, nowOf(deps)],
      );
      const found = await Promise.all(rows.map((one) => reservationById(pool, one.reservation_id)));
      return Promise.all(found.map((row) => viewOf(pool, row)));
    },

    async mergeCarts({ guestCart, intoCart, actor, correlationId }) {
      entry(actor, correlationId);
      if (!isUuidV7(guestCart) || !isUuidV7(intoCart) || guestCart === intoCart) {
        throw new AvailabilityError('AVAIL.BAD_ENTRY');
      }
      const at = nowOf(deps);
      // Only a hold moves: a payment in flight belongs to its order, not to a cart (DM-11 T08).
      const { rows } = await pool.query<{ reservation_id: string }>(
        `UPDATE app.reservation
            SET holder_cart_id = $2, transferred_from_cart_id = holder_cart_id, transferred_at = $3
          WHERE holder_cart_id = $1 AND state = 'held' AND hold_expires_at > $3
          RETURNING reservation_id`,
        [guestCart, intoCart, at],
      );
      const moved = await Promise.all(rows.map((one) => reservationById(pool, one.reservation_id)));
      return Promise.all(moved.map((row) => viewOf(pool, row)));
    },
  };
}
