import { rfc3339, type Envelope, type EnvelopeDraft, type Topic } from '@kalakar/events';
import type { ClientSession, Db } from '@kalakar/mongo';
import type { OutboxSource } from './source.js';

interface MongoEnvelope extends Omit<
  Envelope,
  'occurred_at' | 'recorded_at' | 'client_occurred_at'
> {
  occurred_at: Date;
  recorded_at: Date;
  client_occurred_at: Date | null;
}

interface MongoOutboxRow {
  _id: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: number;
  event_type: string;
  event_version: number;
  topic: Topic;
  envelope: MongoEnvelope;
  status: 'unsent' | 'sent' | 'parked';
  attempt_count: number;
  created_at: Date;
  sent_at?: Date;
  last_error?: string;
}

/** The MongoDB outbox stores timestamps as BSON dates and mirrors the aggregate version. */
export async function writeMongoOutbox(
  db: Db,
  session: ClientSession,
  topic: Topic,
  draft: EnvelopeDraft,
  aggregateVersion: number,
): Promise<void> {
  const now = new Date();
  await db.collection<MongoOutboxRow>('outbox').insertOne(
    {
      _id: draft.event_id,
      aggregate_type: draft.aggregate_type,
      aggregate_id: draft.aggregate_id,
      aggregate_version: aggregateVersion,
      event_type: draft.event_type,
      event_version: draft.event_version,
      topic,
      envelope: {
        ...draft,
        occurred_at: new Date(draft.occurred_at),
        recorded_at: now,
        client_occurred_at:
          draft.client_occurred_at === null ? null : new Date(draft.client_occurred_at),
        payload: { ...draft.payload, aggregate_version: aggregateVersion },
      },
      status: 'unsent',
      attempt_count: 0,
      created_at: now,
    },
    { session },
  );
}

export function mongoSource(service: string, db: Db): OutboxSource {
  const collection = db.collection<MongoOutboxRow>('outbox');
  return {
    service,
    async sweep(limit, skipAggregates) {
      const rows = await collection
        .find({ status: 'unsent', aggregate_id: { $nin: [...skipAggregates] } })
        .sort({ aggregate_id: 1, aggregate_version: 1, created_at: 1, _id: 1 })
        .limit(limit)
        .toArray();
      return rows.map((row) => ({
        outboxId: row._id,
        topic: row.topic,
        aggregateId: row.aggregate_id,
        eventType: row.event_type,
        envelope: wireEnvelope(row.envelope),
        attemptCount: row.attempt_count,
      }));
    },
    async markSent(ids) {
      await collection.updateMany(
        { _id: { $in: ids.map(String) }, status: 'unsent' },
        { $set: { status: 'sent', sent_at: new Date() } },
      );
    },
    async recordFailure(id, error, park) {
      await collection.updateOne(
        { _id: String(id), status: 'unsent' },
        {
          $inc: { attempt_count: 1 },
          $set: { status: park ? 'parked' : 'unsent', last_error: error },
        },
      );
    },
    // The MongoDB validator's sent-at TTL owns deletion, since the app has no remove grant.
    purgeSent: () => Promise.resolve(0),
    async counts() {
      const [unsent, parked, oldest] = await Promise.all([
        collection.countDocuments({ status: 'unsent' }),
        collection.countDocuments({ status: 'parked' }),
        collection.findOne(
          { status: 'unsent' },
          { sort: { created_at: 1 }, projection: { created_at: 1 } },
        ),
      ]);
      return { unsent, parked, oldestUnsent: oldest?.created_at ?? null };
    },
  };
}

function wireEnvelope(stored: MongoEnvelope): Envelope {
  const payload = { ...stored.payload };
  // MongoDB requires a version on every stored document. The AuditRecorded v1 wire payload omits it.
  if (stored.event_type === 'AuditRecorded') delete payload['aggregate_version'];
  return {
    ...stored,
    occurred_at: rfc3339(stored.occurred_at),
    recorded_at: rfc3339(stored.recorded_at),
    client_occurred_at:
      stored.client_occurred_at === null ? null : rfc3339(stored.client_occurred_at),
    payload,
  };
}
