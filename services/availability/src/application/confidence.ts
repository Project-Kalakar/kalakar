import { isDeepStrictEqual } from 'node:util';
import { transaction, type Pool, type Tx } from '@kalakar/db';
import { ConfidenceChanged, ReliabilityRecomputed } from '@kalakar/events';
import { fromDisplayId, newId, toDisplayId } from '@kalakar/ids';
import { consumer, writeOutbox, type Consumer } from '@kalakar/outbox';
import { ruleInForceOrNone } from '@kalakar/rules';
import { FORM, MIRROR, nowOf, type AvailabilityDeps } from './deps.js';

// Decision 0106. A fixed fixture, never a default for real stock or a founder's approval.
const SET = 'availability.confidence';
const ID = '01920000-0000-7000-8000-000000000106';
const SAMPLE = {
  synthetic: true,
  freshness: 60,
  reliability: 30,
  sibling: 10,
  noEvidence: 5000,
  decayDays: 60,
  high: 7500,
  moderate: 5000,
};

export async function seedConfidence(pool: Pool, production: boolean): Promise<void> {
  if (production) throw new Error('AVAIL.SYNTHETIC_RULE');
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query('SET LOCAL ROLE kalakar_availability_owner');
    await tx.query(
      `INSERT INTO app.rule_version
      (rule_version_id,rule_set,version_no,effective_from,body,status,created_by,approved_by)
      VALUES ($1,$2,1,'-infinity',$3,'active','fixture:synthetic','fixture:synthetic')
      ON CONFLICT (rule_version_id) DO NOTHING`,
      [ID, SET, SAMPLE],
    );
  });
}

export async function checkConfidence({ pool, production }: AvailabilityDeps): Promise<void> {
  const { rows } = await pool.query<{ rule_version_id: string; matches: boolean }>(
    `SELECT rule_version_id,body=$3::jsonb AS matches FROM app.rule_version WHERE rule_set=$1
    AND (rule_version_id=$2 OR body->>'synthetic'='true')`,
    [SET, ID, SAMPLE],
  );
  if (production && rows.length > 0) throw new Error('AVAIL.SYNTHETIC_RULE');
  if (rows.some((row) => row.rule_version_id !== ID || !row.matches))
    throw new Error('AVAIL.UNSUPPORTED_CONFIDENCE_RULE');
}

interface Candidate {
  is_synthetic: boolean;
  last_confirmed_at: Date;
  sibling_set_id: string | null;
  pieces_in_window: number | null;
  reliability_score_bp: number | null;
  confidence_bp: number | null;
  confidence_rule_version_id: string | null;
  is_lapsed: boolean;
  lapsed_rule_version_id: string | null;
}

function score(row: Candidate, at: Date, weights: typeof SAMPLE): number {
  const days = Math.max(
    0,
    Math.floor((at.getTime() - row.last_confirmed_at.getTime()) / 86_400_000),
  );
  const freshness = Math.max(0, 1 - days / weights.decayDays) * 10000;
  const record = (row.pieces_in_window ?? 0) > 0 ? row.reliability_score_bp : null;
  return Math.round(
    (freshness * weights.freshness +
      (record ?? weights.noEvidence) * weights.reliability +
      (row.sibling_set_id === null ? 0 : 10000) * weights.sibling) /
      100,
  );
}

/** Called inside the transaction that changed the inputs. A lapse change always needs an event. */
export async function assess(
  tx: Tx,
  deps: AvailabilityDeps,
  piece: string,
  at: Date,
  context: {
    actor: string;
    correlationId: string;
    isSynthetic: boolean;
    causedBy?: { event_id: string };
  },
  lapseChanged = false,
): Promise<void> {
  const {
    rows: [row],
  } = await tx.query<Candidate>(
    `SELECT c.*, r.pieces_in_window, r.reliability_score_bp
    FROM app.reservation_candidate c LEFT JOIN app.artisan_reliability r USING (artisan_id)
    WHERE c.piece_ref=$1 FOR UPDATE OF c`,
    [piece],
  );
  if (row === undefined) return;
  const rule = await ruleInForceOrNone(tx, SET, at);
  let bp: number | null = null;
  if (rule !== undefined) {
    if (deps.production || rule.ruleVersionId !== ID || !isDeepStrictEqual(rule.body, SAMPLE))
      throw new Error('AVAIL.UNSUPPORTED_CONFIDENCE_RULE');
    if (row.is_synthetic) bp = score(row, at, rule.body as typeof SAMPLE);
  }
  const pin = bp === null ? null : ID;
  if (row.confidence_bp !== bp || row.confidence_rule_version_id !== pin) {
    await tx.query(
      `UPDATE app.reservation_candidate SET confidence_bp=$2,
      confidence_rule_version_id=$3,confidence_assessed_at=$4 WHERE piece_ref=$1`,
      [piece, bp, pin, bp === null ? null : at],
    );
  } else if (!lapseChanged) return;
  await writeOutbox(
    tx,
    FORM,
    ConfidenceChanged.topic,
    ConfidenceChanged.create({
      aggregateId: piece,
      context: { ...context, isSynthetic: row.is_synthetic },
      occurredAt: at,
      payload: {
        confidence_bp: bp,
        confidence_rule_version_id: pin,
        is_lapsed: row.is_lapsed,
        lapsed_rule_version_id: row.lapsed_rule_version_id,
      },
    }),
  );
}

export function reliabilityMirror(deps: AvailabilityDeps): Consumer {
  return consumer({
    group: 'availability.reliability',
    topic: ReliabilityRecomputed.topic,
    eventTypes: [ReliabilityRecomputed.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, event) => {
      const maker = fromDisplayId('artisan', event.aggregate_id);
      const body = ReliabilityRecomputed.read(event);
      if (deps.production && event.is_synthetic) throw new Error('AVAIL.SYNTHETIC_RELIABILITY');
      await lockMaker(tx, maker);
      const { rowCount } = await tx.query(
        `INSERT INTO app.artisan_reliability
        (artisan_id,reliability_score_bp,pieces_in_window,recomputed_at,source_event_id)
        VALUES ($1,$2,$3,$4,$5) ON CONFLICT (artisan_id) DO UPDATE SET
        reliability_score_bp=excluded.reliability_score_bp,pieces_in_window=excluded.pieces_in_window,
        recomputed_at=excluded.recomputed_at,source_event_id=excluded.source_event_id
        WHERE artisan_reliability.recomputed_at < excluded.recomputed_at`,
        [maker, body.score_bp, body.pieces_in_window, event.occurred_at, event.event_id],
      );
      if (rowCount === 0) return;
      const { rows } = await tx.query<{ piece_ref: string }>(
        `SELECT piece_ref FROM app.reservation_candidate
        WHERE artisan_id=$1 AND piece_state='listed' ORDER BY piece_id FOR UPDATE`,
        [maker],
      );
      for (const row of rows)
        await assess(tx, deps, row.piece_ref, nowOf(deps), {
          actor: MIRROR,
          correlationId: event.correlation_id,
          isSynthetic: event.is_synthetic,
          causedBy: { event_id: event.event_id },
        });
    },
  });
}

// A listing and the maker's first score can otherwise both see the other as absent.
export async function lockMaker(tx: Tx, maker: string): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [maker]);
}

export async function refreshConfidence(deps: AvailabilityDeps): Promise<void> {
  if (deps.production) return;
  const at = nowOf(deps);
  const { rows } = await deps.pool.query<{
    piece_ref: string;
  }>(`SELECT piece_ref FROM app.reservation_candidate
    WHERE piece_state='listed' AND is_synthetic ORDER BY piece_id`);
  for (const row of rows) {
    try {
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        await assess(tx, deps, row.piece_ref, at, {
          actor: MIRROR,
          correlationId: toDisplayId('req', newId('req')),
          isSynthetic: true,
        });
      });
    } catch {
      deps.alarm('availability.confidence_not_refreshed', { piece: row.piece_ref });
    }
  }
}

export async function confidenceFor(
  deps: AvailabilityDeps,
  piece: string,
  includeSynthetic: boolean,
) {
  const {
    rows: [row],
  } = await deps.pool.query<Candidate>(
    `SELECT is_lapsed,confidence_bp,
    confidence_rule_version_id,is_synthetic FROM app.reservation_candidate
    WHERE piece_ref=$1 AND piece_state='listed' AND (NOT is_synthetic OR $2)`,
    [piece, includeSynthetic && !deps.production],
  );
  if (row?.is_lapsed === true) return 'lapsed' as const;
  if (
    row?.is_synthetic !== true ||
    row.confidence_rule_version_id !== ID ||
    row.confidence_bp === null
  )
    return null;
  return row.confidence_bp >= SAMPLE.high
    ? ('high' as const)
    : row.confidence_bp >= SAMPLE.moderate
      ? ('moderate' as const)
      : ('low' as const);
}
