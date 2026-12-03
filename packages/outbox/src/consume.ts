import { transaction, type Isolation, type Pool, type Tx } from '@kalakar/db';
import type { Envelope, Topic } from '@kalakar/events';
import type { OutboxForm } from './form.js';

export type Outcome = 'handled' | 'duplicate';

/** Something that receives events. The relay calls `handle` once per delivery attempt. */
export interface Consumer {
  /** `<service>.<handler>` (plan §B7). */
  readonly group: string;
  readonly topic: Topic;
  readonly eventTypes: readonly string[];
  readonly handle: (envelope: Envelope) => Promise<Outcome>;
}

const GROUP = /^[a-z_]+\.[a-z_]+$/;

/**
 * A consumer whose effect is one transaction in its own service's database, with the dedup row
 * first (DM-00 §15): `ON CONFLICT DO NOTHING`, and no row inserted means "already handled", an
 * expected thing and not an error. The effect gets the same transaction, so a crash can neither
 * lose it nor run it twice.
 */
export function consumer(spec: {
  readonly group: string;
  readonly topic: Topic;
  readonly eventTypes: readonly string[];
  readonly pool: Pool;
  readonly form: OutboxForm;
  readonly isolation: Exclude<Isolation, 'REPEATABLE READ'>;
  readonly effect: (tx: Tx, envelope: Envelope) => Promise<void>;
}): Consumer {
  if (!GROUP.test(spec.group)) throw new Error(`consumer group: ${spec.group}`);
  return {
    group: spec.group,
    topic: spec.topic,
    eventTypes: spec.eventTypes,
    handle: (envelope) =>
      transaction(spec.pool, { isolation: spec.isolation }, async (tx) => {
        if (!(await claim(tx, spec.form, spec.group, spec.topic, envelope))) return 'duplicate';
        await spec.effect(tx, envelope);
        return 'handled';
      }),
  };
}

/** Inserts the dedup row; false when this group has already handled the event. */
async function claim(
  tx: Tx,
  form: OutboxForm,
  group: string,
  topic: Topic,
  envelope: Envelope,
): Promise<boolean> {
  const result =
    form === 'standard'
      ? await tx.query(
          `INSERT INTO app.processed_event (consumer_group, event_id, topic)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [group, envelope.event_id, topic],
        )
      : await tx.query(
          `INSERT INTO app.processed_event (consumer_group, event_id, event_type, source_topic)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
          [group, envelope.event_id, envelope.event_type, topic],
        );
  return result.rowCount === 1;
}
