import type { Tx } from '@kalakar/db';
import {
  PieceListed,
  PieceLocationChanged,
  PieceReadyReported,
  PieceRetired,
  PieceStateChanged,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, newUuidV7 } from '@kalakar/ids';
import { consumer, type Consumer } from '@kalakar/outbox';
import { FORM, MIRROR, nowOf, type AvailabilityDeps } from '../application/deps.js';
import { close, reservationById } from '../application/reservations.js';
import { assess, lockMaker } from '../application/confidence.js';

const PERSON = /^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

interface MirrorRow {
  piece_id: string;
  bound_reservation_id: string | null;
  is_lapsed: boolean;
  is_synthetic: boolean;
}

const mirrorContext = (envelope: Envelope) => ({
  actor: MIRROR,
  correlationId: envelope.correlation_id,
  causedBy: { event_id: envelope.event_id },
  isSynthetic: envelope.is_synthetic,
});

async function lockPiece(tx: Tx, piece: string): Promise<MirrorRow | undefined> {
  const { rows } = await tx.query<MirrorRow>(
    `SELECT piece_id, bound_reservation_id, is_lapsed, is_synthetic
       FROM app.reservation_candidate WHERE piece_ref = $1 FOR UPDATE`,
    [piece],
  );
  return rows[0];
}

/**
 * `availability.piece_mirror` (DM-11 §03, §10): SVC-03's facts about a piece, never this service's own
 * decisions coming back (`reserved` and `sold` are skipped). `PieceListed` carries no maker, posture
 * or place, so SVC-03 is asked for them before the transaction (decision 0089).
 */
export function pieceMirror(deps: AvailabilityDeps): Consumer {
  const spec = {
    group: 'availability.piece_mirror',
    topic: PieceListed.topic,
    eventTypes: [
      PieceListed.eventType,
      PieceStateChanged.eventType,
      PieceRetired.eventType,
      PieceLocationChanged.eventType,
      PieceReadyReported.eventType,
    ],
  } as const;
  return {
    ...spec,
    handle: async (envelope) => {
      const listing =
        envelope.event_type === PieceListed.eventType
          ? (await deps.pieces().pieces([PieceListed.read(envelope).piece_ref]))[0]
          : undefined;
      return consumer({
        ...spec,
        pool: deps.pool,
        form: FORM,
        isolation: 'READ COMMITTED',
        effect: async (tx, event) => {
          const at = nowOf(deps);
          switch (event.event_type) {
            case PieceListed.eventType: {
              const { piece_ref: piece } = PieceListed.read(event);
              // SVC-03 holds no such piece: delivered again until it does, or looked at by a person.
              if (listing === undefined) throw new Error('AVAIL.LISTED_UNKNOWN');
              await lockMaker(tx, fromDisplayId('artisan', listing.artisan));
              const prior = await lockPiece(tx, piece);
              await tx.query(
                `INSERT INTO app.reservation_candidate (piece_id, piece_ref, artisan_id,
                   stock_posture, piece_state, is_at_hub, last_confirmed_at, is_synthetic)
                 VALUES ($1, $2, $3, $4, 'listed', $5, $6, $7)
                 ON CONFLICT (piece_id) DO UPDATE
                   SET piece_state = 'listed', stock_posture = excluded.stock_posture,
                       is_at_hub = excluded.is_at_hub,
                       last_confirmed_at = GREATEST(reservation_candidate.last_confirmed_at,
                                                    excluded.last_confirmed_at),
                       is_lapsed = false, lapsed_at = NULL, lapsed_window_days = NULL,
                       lapsed_rule_version_id = NULL,
                       bound_reservation_id = CASE
                         WHEN reservation_candidate.bound_reservation_state = 'confirmed' THEN NULL
                         ELSE reservation_candidate.bound_reservation_id END,
                       bound_reservation_state = CASE
                         WHEN reservation_candidate.bound_reservation_state = 'confirmed' THEN NULL
                         ELSE reservation_candidate.bound_reservation_state END`,
                [
                  fromDisplayId('piece', piece),
                  piece,
                  fromDisplayId('artisan', listing.artisan),
                  listing.stockPosture,
                  listing.location === 'at_hub',
                  new Date(event.occurred_at),
                  listing.isSynthetic,
                ],
              );
              await assess(tx, deps, piece, at, mirrorContext(event), prior?.is_lapsed);
              return;
            }
            case PieceStateChanged.eventType:
            case PieceRetired.eventType: {
              const changed =
                event.event_type === PieceRetired.eventType
                  ? { piece_ref: PieceRetired.read(event).piece_ref, to_state: 'retired' as const }
                  : PieceStateChanged.read(event);
              // This service's own decisions, echoed: never mirrored (DM-11 §03).
              if (changed.to_state === 'reserved' || changed.to_state === 'sold') return;
              const row = await lockPiece(tx, changed.piece_ref);
              if (row === undefined) return;
              if (row.bound_reservation_id !== null && changed.to_state !== 'listed') {
                const held = await reservationById(tx, row.bound_reservation_id);
                if (held.state === 'held') {
                  await close(
                    tx,
                    held,
                    { to: 'released', reason: 'RESV.PIECE_WITHDRAWN' },
                    at,
                    mirrorContext(event),
                  );
                }
              }
              await tx.query(
                'UPDATE app.reservation_candidate SET piece_state = $2 WHERE piece_id = $1',
                [row.piece_id, changed.to_state],
              );
              return;
            }
            case PieceLocationChanged.eventType: {
              const moved = PieceLocationChanged.read(event);
              const row = await lockPiece(tx, moved.piece_ref);
              if (row === undefined) return;
              const atHub = moved.to_location === 'at_hub';
              // A piece at the hub is seen: it cannot be lapsed (DM-11 §03).
              await tx.query(
                `UPDATE app.reservation_candidate
                    SET is_at_hub = $2,
                        is_lapsed = is_lapsed AND NOT $2,
                        lapsed_at = CASE WHEN $2 THEN NULL ELSE lapsed_at END,
                        lapsed_window_days = CASE WHEN $2 THEN NULL ELSE lapsed_window_days END,
                        lapsed_rule_version_id = CASE WHEN $2 THEN NULL
                                                      ELSE lapsed_rule_version_id END
                  WHERE piece_id = $1`,
                [row.piece_id, atHub],
              );
              await assess(
                tx,
                deps,
                moved.piece_ref,
                at,
                mirrorContext(event),
                atHub && row.is_lapsed,
              );
              return;
            }
            default: {
              const report = PieceReadyReported.read(event);
              if (!report.ready) return;
              const row = await lockPiece(tx, report.piece_ref);
              if (row === undefined) return;
              await tx.query(
                `UPDATE app.reservation_candidate
                    SET last_confirmed_at = GREATEST(last_confirmed_at, $2),
                        is_lapsed = false, lapsed_at = NULL, lapsed_window_days = NULL,
                        lapsed_rule_version_id = NULL
                  WHERE piece_id = $1`,
                [row.piece_id, new Date(event.occurred_at)],
              );
              await assess(tx, deps, report.piece_ref, at, mirrorContext(event), row.is_lapsed);
              // Who acted, and whom it counts for: a maker has no account, so a person reports for them.
              if (PERSON.test(event.actor)) {
                await tx.query(
                  `INSERT INTO app.availability_confirmation (availability_confirmation_id,
                     piece_id, artisan_id, actor, on_behalf_of, is_delegated,
                     observation_confidence, source_event_id, occurred_at)
                   VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8)
                   ON CONFLICT (source_event_id) DO NOTHING`,
                  [
                    newUuidV7(at),
                    row.piece_id,
                    fromDisplayId('artisan', report.artisan_ref),
                    event.actor,
                    report.artisan_ref,
                    event.observation_confidence,
                    event.event_id,
                    new Date(event.occurred_at),
                  ],
                );
              }
            }
          }
        },
      }).handle(envelope);
    },
  };
}
