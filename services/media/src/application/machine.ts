import { imageScope } from './image-scope.js';
import { MEDIA_TOPIC, type EnvelopeDraft } from '@kalakar/events';
import type { ClientSession, Db, ServiceMongo } from '@kalakar/mongo';
import { writeMongoOutbox } from '@kalakar/outbox';
import type { Authority } from '@kalakar/permissions';
import { clipScope, type ReviewAsset } from '../domain/video.js';
import { writeMediaAudit } from '../events/audit-actions.js';

/**
 * One edge of DM-15's asset machine: a replacement filtered on the state and the version that were
 * read (DM-15 §06, K04, K15), written with its audit record and the event it publishes, if any, in
 * one transaction. False when another writer moved the asset first: then nothing was written.
 */
export function move(
  mongo: ServiceMongo,
  authority: Authority,
  from: ReviewAsset,
  to: ReviewAsset,
  action: string,
  after: Record<string, string>,
  event?: EnvelopeDraft,
): Promise<boolean> {
  return mongo.transaction((session) =>
    moveWithin(mongo.db, session, authority, from, to, action, after, event),
  );
}

/** The same edge, inside a transaction the caller holds. */
export async function moveWithin(
  db: Db,
  session: ClientSession,
  authority: Authority,
  from: ReviewAsset,
  to: ReviewAsset,
  action: string,
  after: Record<string, string>,
  event?: EnvelopeDraft,
): Promise<boolean> {
  if (from.media_kind !== to.media_kind || from.is_synthetic !== to.is_synthetic) return false;
  const scope = from.media_kind === 'video' ? clipScope : imageScope;
  const { matchedCount } = await db
    .collection<ReviewAsset>('asset')
    .replaceOne({ ...scope, _id: from._id, state: from.state, version: from.version }, to, {
      session,
    });
  if (matchedCount === 0) return false;
  await writeMediaAudit(db, session, {
    ...authority,
    entityType: 'media_asset',
    entityId: from._id,
    action,
    // Both sides name the same fields: what was not there before is null.
    change: {
      kind: 'update',
      before: Object.fromEntries(
        Object.keys(after).map((name) => [name, name === 'state' ? from.state : null]),
      ),
      after,
    },
  });
  // DM-15 E02: one event per version of the asset, the version this edge made.
  if (event !== undefined) await writeMongoOutbox(db, session, MEDIA_TOPIC, event, to.version);
  return true;
}
