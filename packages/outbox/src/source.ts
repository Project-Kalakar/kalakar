import { transaction, type Pool } from '@kalakar/db';
import { parkedStatus, type OutboxForm } from './form.js';

export interface OutboxRow {
  readonly outboxId: bigint;
  readonly topic: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly envelope: unknown;
  readonly attemptCount: number;
}

/** One service's outbox, as the relay sees it. The MongoDB form is added with DM-10 (stage 1). */
export interface OutboxSource {
  readonly service: string;
  /** Unsent rows in delivery order, leaving out the aggregates named. */
  readonly sweep: (limit: number, skipAggregates: readonly string[]) => Promise<OutboxRow[]>;
  readonly markSent: (ids: readonly bigint[]) => Promise<void>;
  readonly recordFailure: (id: bigint, error: string, park: boolean) => Promise<void>;
  /** Deletes rows sent more than seven days ago; the archive is the record beyond that. */
  readonly purgeSent: () => Promise<number>;
  readonly counts: () => Promise<{ unsent: number; parked: number; oldestUnsent: Date | null }>;
}

export function postgresSource(spec: {
  readonly service: string;
  readonly pool: Pool;
  readonly form: OutboxForm;
}): OutboxSource {
  const { service, pool, form } = spec;
  const parked = parkedStatus(form);
  return {
    service,
    /**
     * DM-00 §15's sweep: by status, never by a position, because a row that commits late would be
     * stepped over. Its locks end with this short transaction, before anything is delivered
     * (plan §B1.9); the relay is the only sweeper of an outbox and delivers one batch at a time.
     * This is the one place in the platform with SKIP LOCKED.
     */
    sweep: (limit, skipAggregates) =>
      transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rows } = await tx.query<{
          outbox_id: bigint;
          topic: string;
          aggregate_id: string;
          event_type: string;
          envelope: unknown;
          attempt_count: number;
        }>(
          `SELECT outbox_id, topic, aggregate_id, event_type, envelope, attempt_count
             FROM app.outbox
            WHERE status = 'unsent' AND aggregate_id <> ALL($2::text[])
            ORDER BY aggregate_id, outbox_id
            LIMIT $1
            FOR UPDATE SKIP LOCKED`,
          [limit, [...skipAggregates]],
        );
        return rows.map((row) => ({
          outboxId: row.outbox_id,
          topic: row.topic,
          aggregateId: row.aggregate_id,
          eventType: row.event_type,
          envelope: row.envelope,
          attemptCount: row.attempt_count,
        }));
      }),
    async markSent(ids) {
      await pool.query(
        `UPDATE app.outbox SET status = 'sent', sent_at = clock_timestamp()
          WHERE outbox_id = ANY($1::bigint[]) AND status = 'unsent'`,
        [ids.map(String)],
      );
    },
    async recordFailure(id, error, park) {
      await pool.query(
        `UPDATE app.outbox
            SET attempt_count = attempt_count + 1, last_error = $2, status = $3
          WHERE outbox_id = $1 AND status = 'unsent'`,
        [id.toString(), error, park ? parked : 'unsent'],
      );
    },
    async purgeSent() {
      const result = await pool.query(
        `DELETE FROM app.outbox
          WHERE status = 'sent' AND sent_at < clock_timestamp() - interval '7 days'`,
      );
      return result.rowCount ?? 0;
    },
    async counts() {
      const { rows } = await pool.query<{
        unsent: bigint;
        parked: bigint;
        oldest: Date | null;
      }>(
        `SELECT count(*) FILTER (WHERE status = 'unsent') AS unsent,
                count(*) FILTER (WHERE status = $1) AS parked,
                min(created_at) FILTER (WHERE status = 'unsent') AS oldest
           FROM app.outbox`,
        [parked],
      );
      const [row] = rows;
      return {
        unsent: Number(row?.unsent ?? 0n),
        parked: Number(row?.parked ?? 0n),
        oldestUnsent: row?.oldest ?? null,
      };
    },
  };
}
