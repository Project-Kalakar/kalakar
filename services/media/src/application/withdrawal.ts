import { mediaWithdrawal, type MediaContract } from '@kalakar/contracts';
import { ConsentRecorded, ConsentWithdrawn, type Envelope } from '@kalakar/events';
import { newUuidV7 } from '@kalakar/ids';
import type { ServiceMongo } from '@kalakar/mongo';
import type { Consumer } from '@kalakar/outbox';
import { authorise, systemAuthority, type AccessContract } from '@kalakar/permissions';
import type { ReviewAsset } from '../domain/video.js';
import type { VideoReview } from './video-review.js';
import { MediaError } from '../domain/errors.js';
import type { Cdn } from '../infrastructure/cdn.js';
import type { Library } from '../infrastructure/library.js';
import { withdrawnEvent } from '../events/asset-events.js';
import { move, moveWithin } from './machine.js';
import { findAsset, viewOf } from './review.js';

const LIKENESS = 'likeness';

interface LikenessConsent {
  _id: string;
  decision: 'granted' | 'withdrawn';
  vault_consent_seq: number;
  notice_version: number;
  source_event_id: string;
  updated_at: Date;
}

interface WithdrawalDeps {
  readonly videos?: VideoReview;
  readonly mongo: ServiceMongo;
  readonly library: Library;
  readonly cdn: Cdn;
  readonly access: () => AccessContract;
  /** Tests only: called just before a consent is recorded, so that a test can order two of them. */
  readonly beforeRecord?: (envelope: Envelope) => Promise<void>;
}

/**
 * approved → withdrawn (DM-15 §06, §09). The public copies are taken away and the CDN told to
 * forget them before the record says so; the private binaries stay, because withdrawing a picture
 * from view is not erasing it.
 */
async function unpublish(
  library: Library,
  cdn: Cdn,
  asset: ReviewAsset,
): Promise<{ invalidation: string }> {
  if (asset.media_kind !== 'image') throw new MediaError('MEDIA.ASSET_CHANGED');
  const prefix = asset.cdn_prefix ?? `pub/${asset._id}/`;
  for (const { profile, format } of asset.variants ?? []) {
    await library.unpublish(`${prefix}${profile}.${format}`);
  }
  return { invalidation: await cdn.invalidate(prefix) };
}

function withdrawn(
  asset: ReviewAsset,
  reasonCode: string,
  by: string,
  invalidation: string,
  now: Date,
): ReviewAsset {
  const next: ReviewAsset = {
    ...asset,
    state: 'withdrawn',
    withdrawal: {
      reason_code: reasonCode,
      withdrawn_by: by,
      withdrawn_at: now,
      cdn_invalidation_id: invalidation,
    },
    version: asset.version + 1,
    updated_at: now,
  };
  delete next.cdn_prefix; // DM-15 N42: only an approved asset has a public path
  return next;
}

export function withdrawal({
  mongo,
  library,
  cdn,
  access,
  beforeRecord,
  videos,
}: WithdrawalDeps): Pick<MediaContract, 'withdrawAsset'> & { readonly likeness: Consumer } {
  const assets = mongo.db.collection<ReviewAsset>('asset');
  const mirror = mongo.db.collection<LikenessConsent>('likeness_consent');
  const processed = mongo.db.collection<{
    _id: string;
    consumer_group: string;
    event_id: string;
    topic: string;
    processed_at: Date;
  }>('processed_event');
  const group = 'media.likeness';
  async function remove(asset: ReviewAsset) {
    if (asset.media_kind === 'image') return unpublish(library, cdn, asset);
    if (!videos || !asset.is_synthetic) throw new MediaError('MEDIA.ASSET_CHANGED');
    return { invalidation: await videos.remove(asset._id) };
  }

  /** DM-15 §11: one consumer group for both consent events, newest sequence wins (L01, L02). */
  async function handle(envelope: Envelope): Promise<'handled' | 'duplicate'> {
    if (
      (await processed.findOne({ consumer_group: group, event_id: envelope.event_id })) !== null
    ) {
      return 'duplicate';
    }
    const taken = envelope.event_type === ConsentWithdrawn.eventType;
    const payload = (taken ? ConsentWithdrawn : ConsentRecorded).read(envelope);
    const relevant = payload.purpose_code === LIKENESS;
    const before = relevant ? await mirror.findOne({ _id: payload.principal_id }) : null;
    const newest = relevant && (before === null || before.vault_consent_seq < payload.consent_seq);
    // Unpublished before the record says so, outside the transaction: storage is not transactional.
    const unpublished = new Map<string, { asset: ReviewAsset; invalidation: string }>();
    // Any newer grant supersedes the sequence pinned by a published recording.
    // Do not claim a withdrawal if the vault sent a new grant.
    const reason = taken ? 'MEDIA.CONSENT_WITHDRAWN' : 'MEDIA.TAKEDOWN';
    if (newest && (taken || videos)) {
      const shown = await assets
        .find<ReviewAsset | { media_kind: 'document' }>({
          ...(!taken && { media_kind: 'video' as const }),
          likeness_principal_id: payload.principal_id,
          state: 'approved',
        })
        .toArray();
      // Refuse the whole event before removing anything if any live file
      // cannot be taken down on this stack.
      if (
        !shown.every(
          (asset): asset is ReviewAsset =>
            asset.media_kind === 'image' ||
            (asset.media_kind === 'video' &&
              !!videos &&
              envelope.is_synthetic &&
              asset.is_synthetic),
        )
      )
        throw new MediaError('MEDIA.ASSET_CHANGED');
      for (const asset of shown) {
        unpublished.set(asset._id, { asset, ...(await remove(asset)) });
      }
    }
    const authority = systemAuthority('system:media.likeness_consumer', 'media.likeness.apply', {
      correlationId: envelope.correlation_id,
      causedBy: { event_id: envelope.event_id },
      isSynthetic: envelope.is_synthetic,
    });
    const now = new Date();
    await beforeRecord?.(envelope);
    try {
      return await mongo.transaction(async (session): Promise<'handled'> => {
        // The dedup row first (DM-00 §15): insert-only, so a second delivery meets its own key.
        await processed.insertOne(
          {
            _id: newUuidV7(),
            consumer_group: group,
            event_id: envelope.event_id,
            topic: ConsentRecorded.topic,
            processed_at: now,
          },
          { session },
        );
        if (!newest) return 'handled';
        // DM-15 L02: newest sequence wins. An older one finds no match, tries to insert a key that
        // exists, and is refused: the transaction ends, and the relay tries again, finding it old.
        await mirror.replaceOne(
          { _id: payload.principal_id, vault_consent_seq: { $lt: payload.consent_seq } },
          {
            decision: taken ? 'withdrawn' : 'granted',
            vault_consent_seq: payload.consent_seq,
            notice_version: payload.notice_version,
            source_event_id: envelope.event_id,
            updated_at: now,
          },
          { upsert: true, session },
        );
        for (const { asset, invalidation } of unpublished.values()) {
          const next = withdrawn(asset, reason, authority.context.actor, invalidation, now);
          // The same transaction as the mirror (DM-15 §09): both move, or neither does.
          const moved = await moveWithin(
            mongo.db,
            session,
            authority,
            asset,
            next,
            asset.media_kind === 'video' ? 'video_withdrawn' : 'withdrawn',
            { state: 'withdrawn', 'withdrawal.reason_code': reason },
            withdrawnEvent(next, reason, authority.context),
          );
          if (!moved) throw new MediaError('MEDIA.ASSET_CHANGED');
        }
        return 'handled';
      });
    } catch (error) {
      if (alreadyHandled(error)) return 'duplicate';
      throw error;
    }
  }

  return {
    likeness: {
      group,
      topic: ConsentRecorded.topic,
      eventTypes: [ConsentRecorded.eventType, ConsentWithdrawn.eventType],
      handle: (envelope) => (videos ? videos.serial(() => handle(envelope)) : handle(envelope)),
    },

    /** A picture replaced by a better one, or taken down, by staff who may withdraw (DM-15 §06). */
    async withdrawAsset(caller, input) {
      const { assetRef, reasonCode } = mediaWithdrawal.parse(input);
      const authority = await authorise(access(), { caller, permission: 'media.withdraw' });
      const takeDown = async () => {
        const asset = await findAsset(assets, assetRef, authority, videos);
        if (asset.state !== 'approved') throw new MediaError('MEDIA.NOT_APPROVED');
        const { invalidation } = await remove(asset);
        const next = withdrawn(
          asset,
          reasonCode,
          authority.context.actor,
          invalidation,
          new Date(),
        );
        const moved = await move(
          mongo,
          authority,
          asset,
          next,
          asset.media_kind === 'video' ? 'video_withdrawn' : 'withdrawn',
          { state: 'withdrawn', 'withdrawal.reason_code': reasonCode },
          withdrawnEvent(next, reasonCode, authority.context),
        );
        if (!moved) throw new MediaError('MEDIA.ASSET_CHANGED');
        return viewOf(library, next, videos);
      };
      return videos ? videos.serial(takeDown) : takeDown();
    },
  };
}

/** A duplicate key on the dedup row's own index: this group has handled the event. */
function alreadyHandled(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 11000 &&
    'keyPattern' in error &&
    typeof error.keyPattern === 'object' &&
    error.keyPattern !== null &&
    'event_id' in error.keyPattern
  );
}
