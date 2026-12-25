import {
  AssetApproved,
  AssetRejected,
  AssetWithdrawn,
  type EnvelopeDraft,
  type EventContext,
} from '@kalakar/events';
import { toDisplayId, type Id } from '@kalakar/ids';
import type { ReviewAsset } from '../domain/video.js';
import { MediaError } from '../domain/errors.js';

/**
 * DM-15 §11: what Media tells the rest of the platform about an asset, written in the transaction
 * that changes it. No payload names the person in a picture or its uploader (E07).
 */
type Approved = Parameters<typeof AssetApproved.create>[0]['payload'];
type Rejected = Parameters<typeof AssetRejected.create>[0]['payload'];
type Withdrawn = Parameters<typeof AssetWithdrawn.create>[0]['payload'];
type Subject = Pick<Approved, 'media_kind' | 'usage' | 'subject_kind' | 'subject_id'>;

function subjectOf(asset: ReviewAsset): Subject {
  // The asset's own validator holds both to DM-15's vocabularies; the event's schema checks again.
  return {
    ...(asset.media_kind === 'video' && { media_kind: 'video' as const }),
    usage: asset.usage as Subject['usage'],
    subject_kind: asset.subject_kind as Subject['subject_kind'],
    subject_id: asset.subject_id,
  };
}

const aggregateId = (asset: ReviewAsset) => toDisplayId('asset', asset._id as Id<'asset'>);

export function approvedEvent(asset: ReviewAsset, context: EventContext): EnvelopeDraft {
  if (asset.cdn_prefix === undefined) throw new MediaError('MEDIA.NOT_APPROVED');
  const profiles =
    asset.media_kind === 'video'
      ? ['720p', '480p', 'poster']
      : [...new Set((asset.variants ?? []).map(({ profile }) => profile))];
  return AssetApproved.create({
    aggregateId: aggregateId(asset),
    payload: {
      ...subjectOf(asset),
      cdn_prefix: asset.cdn_prefix,
      profiles: profiles as Approved['profiles'],
    },
    context,
  });
}

export function rejectedEvent(
  asset: ReviewAsset,
  stage: Rejected['stage'],
  reasonCodes: readonly string[],
  context: EventContext,
): EnvelopeDraft {
  return AssetRejected.create({
    aggregateId: aggregateId(asset),
    payload: { ...subjectOf(asset), stage, reason_codes: [...reasonCodes] },
    context,
  });
}

export function withdrawnEvent(
  asset: ReviewAsset,
  reasonCode: Withdrawn['reason_code'],
  context: EventContext,
): EnvelopeDraft {
  return AssetWithdrawn.create({
    aggregateId: aggregateId(asset),
    payload: { ...subjectOf(asset), reason_code: reasonCode },
    context,
  });
}
