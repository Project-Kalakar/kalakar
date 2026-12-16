import type { PieceState } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import {
  PiecesReserved,
  ReservationConfirmed,
  ReservationExpired,
  ReservationReleased,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, isUuidV7 } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { FORM } from '../application/deps.js';
import { moveState } from '../application/lifecycle.js';
import { recorderAuthority } from './subjects.js';

interface MirrorRow {
  piece_id: string;
  display_id: string;
  state: PieceState;
  availability_event_seq: string;
}

const piecesOf = (envelope: Envelope) => {
  switch (envelope.event_type) {
    case PiecesReserved.eventType:
      return PiecesReserved.read(envelope).pieces;
    case ReservationConfirmed.eventType:
      return ReservationConfirmed.read(envelope).pieces;
    case ReservationExpired.eventType:
      return ReservationExpired.read(envelope).pieces;
    default:
      return ReservationReleased.read(envelope).pieces;
  }
};

/** The edge each event asks for, from the state it expects (DM-06 §03's reservation_evidence rows). */
function edgeOf(envelope: Envelope, state: PieceState): PieceState | null {
  switch (envelope.event_type) {
    case PiecesReserved.eventType:
      return state === 'listed' ? 'reserved' : null;
    case ReservationConfirmed.eventType:
      return state === 'reserved' ? 'sold' : null;
    default:
      return state === 'reserved' || state === 'sold' ? 'listed' : null;
  }
}

/**
 * `piece.availability` (DM-06 §03, §13): SVC-08 decides a piece's reservation and sale; this records
 * them. Each piece's events are numbered without gaps but travel on several partitions, so the one at
 * +1 is applied, one at or below is skipped, and one ahead is held until its turn (DM-06 T-06.13).
 */
export function availabilityMirror(pool: Pool): Consumer {
  return consumer({
    group: 'piece.availability',
    topic: PiecesReserved.topic,
    eventTypes: [
      PiecesReserved.eventType,
      ReservationConfirmed.eventType,
      ReservationExpired.eventType,
      ReservationReleased.eventType,
    ],
    pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      for (const { piece_ref: piece, seq } of piecesOf(envelope)) {
        await take(tx, envelope, piece, seq);
      }
    },
  });
}

async function take(tx: Tx, envelope: Envelope, piece: string, seq: number): Promise<void> {
  const { rows } = await tx.query<MirrorRow>(
    `SELECT piece_id, display_id, state, availability_event_seq FROM app.piece
      WHERE display_id = $1 FOR UPDATE`,
    [piece],
  );
  const [row] = rows;
  // A piece this database does not hold (DM-06: the hold declines it too).
  if (row === undefined) return;
  const current = Number(row.availability_event_seq);
  if (seq <= current) return;
  if (seq > current + 1) {
    await tx.query(
      `INSERT INTO app.availability_event_held (piece_id, availability_event_seq, event_id,
         event_type, reservation_ref, envelope) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [
        row.piece_id,
        seq,
        envelope.event_id,
        envelope.event_type,
        fromDisplayId('resv', envelope.aggregate_id),
        JSON.stringify(envelope),
      ],
    );
    return;
  }
  let state = await apply(tx, row, envelope, seq);
  // Its turn has come for whatever was held behind it.
  for (let next = seq + 1; ; next += 1) {
    const { rows: held } = await tx.query<{ envelope: Envelope }>(
      `DELETE FROM app.availability_event_held WHERE piece_id = $1 AND availability_event_seq = $2
       RETURNING envelope`,
      [row.piece_id, next],
    );
    const [waiting] = held;
    if (waiting === undefined) return;
    state = await apply(tx, { ...row, state }, waiting.envelope, next);
  }
}

/** One event applied at its number: the state's edge if it has one, and the high-water always. */
async function apply(tx: Tx, row: MirrorRow, envelope: Envelope, seq: number): Promise<PieceState> {
  if (!isUuidV7(envelope.event_id) || !Number.isSafeInteger(seq)) {
    throw new Error('PIECE.BAD_AVAILABILITY_EVENT');
  }
  const to = edgeOf(envelope, row.state);
  const resv = fromDisplayId('resv', envelope.aggregate_id);
  const evidence = `, availability_event_id = '${envelope.event_id}', availability_event_seq = ${seq.toString()}`;
  if (to !== null) {
    const reservation = to === 'listed' ? 'NULL' : `'${resv}'`;
    await moveState(
      tx,
      row,
      row.state,
      to,
      null,
      recorderAuthority(envelope).context,
      `, reservation_ref = ${reservation}${evidence}`,
    );
    return to;
  }
  await tx.query(
    `UPDATE app.piece SET availability_event_id = $2, availability_event_seq = $3
      WHERE piece_id = $1`,
    [row.piece_id, envelope.event_id, seq],
  );
  return row.state;
}
