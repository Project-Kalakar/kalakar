import { transaction, type Tx } from '@kalakar/db';
import { ConfidenceChanged } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { ruleInForce } from '@kalakar/rules';
import {
  ABANDONMENT_MS,
  ABANDONMENT_SWEEPER,
  FORM,
  HOLD_SWEEPER,
  STALENESS_SET,
  STALENESS_SWEEPER,
  nowOf,
  type AvailabilityDeps,
} from './deps.js';
import { close, reservationById } from './reservations.js';

const BATCH = 200;
const correlation = () => toDisplayId('req', newId('req'));
const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? String(error.code) : 'unexpected';

/**
 * D-29's fifteen minutes (DM-11 §05): every hold past its time ends, each alone, so one refusal is
 * reported and never stops the others. A payment in flight is not in the index this reads.
 */
export async function holdSweep(deps: AvailabilityDeps): Promise<void> {
  const at = nowOf(deps);
  const { rows } = await deps.pool.query<{ reservation_id: string; reservation_ref: string }>(
    `SELECT reservation_id, reservation_ref FROM app.reservation
      WHERE state = 'held' AND hold_expires_at <= $1
      ORDER BY hold_expires_at LIMIT ${BATCH.toString()}`,
    [at],
  );
  for (const { reservation_id: id, reservation_ref: ref } of rows) {
    try {
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await tx.query('SELECT 1 FROM app.reservation WHERE reservation_id = $1 FOR UPDATE', [id]);
        const row = await reservationById(tx, id);
        // Paid for, released or expired since it was listed.
        if (row.state !== 'held') return;
        await close(tx, row, { to: 'expired', reason: 'RESV.HOLD_TTL' }, at, {
          actor: HOLD_SWEEPER,
          correlationId: correlation(),
          isSynthetic: row.is_synthetic,
        });
      });
    } catch (error) {
      deps.alarm('availability.hold_not_expired', { reservation: ref, error: codeOf(error) });
    }
  }
}

interface StaleRow {
  piece_id: string;
  piece_ref: string;
  bound_reservation_id: string | null;
  is_synthetic: boolean;
}

/**
 * Blueprint §10's sixty days (DM-11 §03), read live: a village piece listed where it was made and
 * unconfirmed for the window in force now can no longer be bound, and the shop is told. A hold on it
 * is released first; a piece already being paid for is left to its payment.
 */
export async function stalenessSweep(deps: AvailabilityDeps): Promise<void> {
  const at = nowOf(deps);
  const rule = await ruleInForce(deps.pool, STALENESS_SET, at);
  const days = (rule.body as { window_days: number }).window_days;
  const { rows } = await deps.pool.query<StaleRow>(
    `SELECT piece_id, piece_ref, bound_reservation_id, is_synthetic
       FROM app.reservation_candidate
      WHERE stock_posture = 'village_held' AND NOT is_at_hub AND NOT is_lapsed
        AND piece_state = 'listed'
        AND (bound_reservation_state IS NULL OR bound_reservation_state = 'held')
        AND last_confirmed_at + make_interval(days => $2) <= $1
      ORDER BY piece_id LIMIT ${BATCH.toString()}`,
    [at, days],
  );
  for (const stale of rows) {
    try {
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const context = {
          actor: STALENESS_SWEEPER,
          correlationId: correlation(),
          isSynthetic: stale.is_synthetic,
        };
        if (stale.bound_reservation_id !== null) {
          const held = await reservationById(tx, stale.bound_reservation_id);
          if (held.state === 'held') {
            await close(tx, held, { to: 'released', reason: 'RESV.PIECE_LAPSED' }, at, context);
          }
        }
        const { rowCount } = await tx.query(
          `UPDATE app.reservation_candidate
              SET is_lapsed = true, lapsed_at = $2, lapsed_window_days = $3,
                  lapsed_rule_version_id = $4
            WHERE piece_id = $1 AND NOT is_lapsed AND NOT is_at_hub
              AND bound_reservation_id IS NULL
              AND last_confirmed_at + make_interval(days => $3) <= $2`,
          [stale.piece_id, at, days, rule.ruleVersionId],
        );
        if (rowCount === 1) {
          await toldConfidence(tx, stale.piece_ref, at, context, {
            lapsed: true,
            lapsedRule: rule.ruleVersionId,
          });
        }
      });
    } catch (error) {
      deps.alarm('availability.piece_not_lapsed', { piece: stale.piece_ref, error: codeOf(error) });
    }
  }
}

/** The shop's "available": confidence is not assessed until a rule exists (DM-11 §04). */
export async function toldConfidence(
  tx: Tx,
  piece: string,
  at: Date,
  context: {
    readonly actor: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
  state: { readonly lapsed: boolean; readonly lapsedRule: string | null },
): Promise<void> {
  await writeOutbox(
    tx,
    FORM,
    ConfidenceChanged.topic,
    ConfidenceChanged.create({
      aggregateId: piece,
      context,
      occurredAt: at,
      payload: {
        confidence_bp: null,
        confidence_rule_version_id: null,
        is_lapsed: state.lapsed,
        lapsed_rule_version_id: state.lapsedRule,
      },
    }),
  );
}

/**
 * Blueprint §12's two hours (DM-11 §07): a payment pending that long is asked about, outside any
 * transaction, and released only on the gateway's terminal answer. Captured, still pending, or no
 * answer at all: it is left, and asked again on the next run. Never a blind timer.
 */
export async function abandonmentSweep(deps: AvailabilityDeps): Promise<void> {
  const at = nowOf(deps);
  const { rows } = await deps.pool.query<{ payment_intent_id: string }>(
    `SELECT DISTINCT payment_intent_id FROM app.reservation
      WHERE state = 'payment_pending' AND payment_initiated_at <= $1
      ORDER BY payment_intent_id LIMIT ${BATCH.toString()}`,
    [new Date(at.getTime() - ABANDONMENT_MS)],
  );
  for (const { payment_intent_id: intent } of rows) {
    const ref = toDisplayId('pay', intent as Id<'pay'>);
    try {
      const answer = await deps.payments().status(ref);
      if (answer.kind !== 'failed' || answer.failureClass === 'gateway_timeout') continue;
      const failure = answer.failureClass;
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows: paying } = await tx.query<{ reservation_id: string }>(
          `SELECT reservation_id FROM app.reservation
            WHERE payment_intent_id = $1 AND state = 'payment_pending' AND payment_initiated_at <= $2
            ORDER BY reservation_id FOR UPDATE`,
          [intent, new Date(at.getTime() - ABANDONMENT_MS)],
        );
        for (const { reservation_id: id } of paying) {
          const row = await reservationById(tx, id);
          await close(tx, row, { to: 'released', reason: 'RESV.PAYMENT_ABANDONED', failure }, at, {
            actor: ABANDONMENT_SWEEPER,
            correlationId: correlation(),
            isSynthetic: row.is_synthetic,
          });
        }
      });
    } catch (error) {
      deps.alarm('availability.payment_not_resolved', { intent: ref, error: codeOf(error) });
    }
  }
}
