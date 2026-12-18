import {
  FIRST_INSPECTIONS,
  ORIGINAL_DISPATCH,
  MAKER_CONFIRMATION,
  type ContractResolver,
} from '@kalakar/contracts';
import { transaction, type Pool } from '@kalakar/db';
import { ReliabilityRecomputed } from '@kalakar/events';
import { newUuidV7, newId, toDisplayId } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { FORM } from './deps.js';

const HOUR = 3600000;
const ist = (time: Date) => new Date(time.getTime() + 5.5 * HOUR);
function previousMonth(now: Date) {
  const end = ist(now);
  const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 1, 1));
  const next = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 1));
  return {
    start: start.toISOString().slice(0, 10),
    end: next.toISOString().slice(0, 10),
    from: new Date(start.getTime() - 5.5 * HOUR),
    until: new Date(next.getTime() - 5.5 * HOUR),
  };
}

interface Evidence {
  onTime: boolean;
  passed: boolean;
  hours: number | null;
}

// Synthetic test policy only (0107). Missing replies are unknown, never instantaneous.
function metric(rows: readonly Evidence[]) {
  const count = rows.length;
  if (count === 0) return { count, onTime: 0, pass: 0, latency: null, score: 0 };
  const onTime = Math.round((rows.filter((r) => r.onTime).length * 10000) / count);
  const pass = Math.round((rows.filter((r) => r.passed).length * 10000) / count);
  const replies = rows.flatMap((r) => (r.hours === null ? [] : [r.hours]));
  const latency =
    replies.length === 0
      ? null
      : Math.round((replies.reduce((sum, h) => sum + h, 0) * 100) / replies.length) / 100;
  const response = latency === null ? null : 10000 / (1 + latency / 24);
  const score = Math.round(
    response === null ? (onTime + pass) / 2 : (onTime + pass + response) / 3,
  );
  return { count, onTime, pass, latency, score };
}

export async function recomputeReliability(
  pool: Pool,
  contracts: ContractResolver,
  production: boolean,
  now: Date,
): Promise<void> {
  if (production) throw new Error('ARTISAN.SYNTHETIC_RELIABILITY');
  const month = previousMonth(now);
  const evidence = new Map<string, Evidence[]>();
  const inspections = await contracts.resolve(FIRST_INSPECTIONS).read(month.from, month.until);
  for (const { piece, receivedAt, passed } of inspections) {
    const order = await contracts.resolve(ORIGINAL_DISPATCH).read(piece, receivedAt);
    if (order === null) continue;
    const report = await contracts
      .resolve(MAKER_CONFIRMATION)
      .read(piece, order.paidAt, receivedAt);
    if (report === null) continue;
    const rows = evidence.get(report.artisan) ?? [];
    rows.push({
      passed,
      onTime: ist(receivedAt).toISOString().slice(0, 10) <= order.dispatchBy,
      hours:
        report.confirmedAt === null
          ? null
          : (report.confirmedAt.getTime() - order.paidAt.getTime()) / HOUR,
    });
    evidence.set(report.artisan, rows);
  }
  const { rows } = await pool.query<{ artisan_id: string; display_id: string }>(
    'SELECT artisan_id,display_id FROM app.artisan WHERE is_synthetic AND verified_at < $1 ORDER BY artisan_id',
    [month.until],
  );
  for (const maker of rows) {
    const m = metric(evidence.get(maker.display_id) ?? []);
    await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const { rowCount } = await tx.query(
        `INSERT INTO app.reliability_metric AS old
      (metric_id,artisan_id,window_start,window_end,on_time_rate_bp,qc_pass_rate_bp,
      response_latency_hours,pieces_in_window,reliability_score_bp,computed_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (artisan_id,window_start) DO UPDATE SET
        on_time_rate_bp=excluded.on_time_rate_bp,qc_pass_rate_bp=excluded.qc_pass_rate_bp,
        response_latency_hours=excluded.response_latency_hours,pieces_in_window=excluded.pieces_in_window,
        reliability_score_bp=excluded.reliability_score_bp,computed_at=excluded.computed_at
      WHERE old.computed_at < excluded.computed_at AND
        (old.on_time_rate_bp,old.qc_pass_rate_bp,old.response_latency_hours,old.pieces_in_window,old.reliability_score_bp)
        IS DISTINCT FROM
        (excluded.on_time_rate_bp,excluded.qc_pass_rate_bp,excluded.response_latency_hours,excluded.pieces_in_window,excluded.reliability_score_bp)`,
        [
          newUuidV7(now),
          maker.artisan_id,
          month.start,
          month.end,
          m.onTime,
          m.pass,
          m.latency,
          m.count,
          m.score,
          now,
        ],
      );
      if (rowCount === 0) return;
      await writeOutbox(
        tx,
        FORM,
        ReliabilityRecomputed.topic,
        ReliabilityRecomputed.create({
          aggregateId: maker.display_id,
          occurredAt: now,
          context: {
            actor: 'system:artisan.reliability',
            correlationId: toDisplayId('req', newId('req')),
            isSynthetic: true,
          },
          payload: { score_bp: m.score, pieces_in_window: m.count },
        }),
      );
    });
  }
}
