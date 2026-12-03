import { parseEnvelope, type Envelope } from '@kalakar/events';
import type { EventArchive } from './archive.js';
import type { Consumer } from './consume.js';
import type { OutboxRow, OutboxSource } from './source.js';

export interface RelayEvents {
  /** An event gave up after ten attempts. P1 on a money topic, P2 otherwise (DM-00 §15). */
  readonly onParked?: (parked: {
    readonly service: string;
    readonly topic: string;
    readonly eventType: string;
    readonly aggregateId: string;
    readonly severity: 'P1' | 'P2';
    readonly error: string;
  }) => void;
  /** A whole sweep failed (a database or the archive is unreachable). Nothing was lost. */
  readonly onSweepError?: (service: string, error: unknown) => void;
}

export interface RelayOptions extends RelayEvents {
  readonly sources: readonly OutboxSource[];
  readonly consumers: readonly Consumer[];
  readonly archive: EventArchive;
  readonly batchSize?: number;
  readonly now?: () => number;
}

/** What one sweep of one outbox did. */
export interface SweepResult {
  readonly delivered: number;
  readonly failed: number;
  readonly parked: number;
  /** The batch was full, so there may be more at once. */
  readonly more: boolean;
}

const MAX_ATTEMPTS = 10;
const BASE_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 5 * 60 * 1_000;

/**
 * The relay (plan §B7): the only thing that takes events out of an outbox.
 *
 * Delivery is at least once. An event is marked sent only when every consumer has handled it
 * (or had already) and the archive holds it; a crash in between delivers it again, and the
 * consumers' dedup rows refuse it. Events of one aggregate are delivered in the order they were
 * written: while one is waiting to be retried, the later ones wait behind it. A parked one no
 * longer holds them up.
 */
export class Relay {
  readonly #options: RelayOptions;
  readonly #now: () => number;
  readonly #batchSize: number;
  // Aggregates waiting for a retry, per service. Only a delay: after a restart the retry comes
  // sooner, and the attempt count is in the row.
  readonly #waiting = new Map<string, Map<string, number>>();
  readonly #sweeping = new Map<string, Promise<SweepResult>>();

  constructor(options: RelayOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#batchSize = options.batchSize ?? 500;
    const groups = options.consumers.map((c) => `${c.group} ${c.topic}`);
    if (new Set(groups).size !== groups.length) throw new Error('a consumer group is wired twice');
  }

  /** Sweeps every outbox until none has a full batch left. */
  async sweepAll(): Promise<void> {
    await Promise.all(
      this.#options.sources.map(async (source) => {
        try {
          while ((await this.sweep(source)).more);
        } catch (error) {
          this.#options.onSweepError?.(source.service, error);
        }
      }),
    );
  }

  /** Sweeps one outbox once. Calls for the same outbox never overlap: the second joins the first. */
  sweep(source: OutboxSource): Promise<SweepResult> {
    const running = this.#sweeping.get(source.service);
    if (running !== undefined) return running;
    const sweep = this.#sweep(source).finally(() => this.#sweeping.delete(source.service));
    this.#sweeping.set(source.service, sweep);
    return sweep;
  }

  async #sweep(source: OutboxSource): Promise<SweepResult> {
    const waiting = this.#waitingOf(source.service);
    for (const [aggregate, until] of waiting) {
      if (until <= this.#now()) waiting.delete(aggregate);
    }
    const rows = await source.sweep(this.#batchSize, [...waiting.keys()]);
    const delivered: { row: OutboxRow; envelope: Envelope }[] = [];
    const held = new Set<string>();
    let failed = 0;
    let parked = 0;
    for (const row of rows) {
      if (held.has(row.aggregateId)) continue;
      try {
        delivered.push({ row, envelope: await this.#deliver(row) });
      } catch (error) {
        failed += 1;
        const attempt = row.attemptCount + 1;
        const park = attempt >= MAX_ATTEMPTS;
        const reason = describe(error);
        await source.recordFailure(row.outboxId, reason, park);
        if (park) {
          parked += 1;
          this.#options.onParked?.({
            service: source.service,
            topic: row.topic,
            eventType: row.eventType,
            aggregateId: row.aggregateId,
            severity: row.topic.startsWith('kalakar.money.') ? 'P1' : 'P2',
            error: reason,
          });
        } else {
          held.add(row.aggregateId);
          const wait = Math.min(BASE_BACKOFF_MS * 2 ** (attempt - 1), MAX_BACKOFF_MS);
          waiting.set(row.aggregateId, this.#now() + wait);
        }
      }
    }
    // Archived before it is marked sent: an event the archive does not hold is delivered again.
    for (const [topic, ofTopic] of Map.groupBy(delivered, (d) => d.row.topic)) {
      await this.#options.archive.append(
        topic,
        ofTopic.map((d) => d.envelope),
      );
      await source.markSent(ofTopic.map((d) => d.row.outboxId));
    }
    return {
      delivered: delivered.length,
      failed,
      parked,
      more: rows.length === this.#batchSize && delivered.length + parked > 0,
    };
  }

  /** Every subscribed consumer, one after another; the first failure stops this attempt. */
  async #deliver(row: OutboxRow): Promise<Envelope> {
    const envelope = parseEnvelope(row.envelope);
    for (const consumer of this.#options.consumers) {
      if (consumer.topic === row.topic && consumer.eventTypes.includes(row.eventType)) {
        await consumer.handle(envelope);
      }
    }
    return envelope;
  }

  #waitingOf(service: string): Map<string, number> {
    const found = this.#waiting.get(service) ?? new Map<string, number>();
    this.#waiting.set(service, found);
    return found;
  }
}

/**
 * What `last_error` keeps: the error's kind and codes. Never its message, which can quote a row's
 * values, and personal data is never logged (plan §B1.8).
 */
export function describe(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const parts = [error.name];
  for (const key of ['code', 'constraint', 'table'] as const) {
    const value: unknown = (error as unknown as Record<string, unknown>)[key];
    if (typeof value === 'string' && /^[A-Za-z0-9_.]{1,80}$/.test(value)) {
      parts.push(`${key}=${value}`);
    }
  }
  const guard = /^(KLK\.[A-Z_]+)/.exec(error.message)?.[1];
  if (guard !== undefined) parts.push(guard);
  return parts.join(' ');
}
