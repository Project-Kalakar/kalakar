import {
  AssetApproved,
  AssetRejected,
  AssetWithdrawn,
  type EnvelopeDraft,
  type EventContext,
} from '@kalakar/events';
import { toDisplayId, type Id } from '@kalakar/ids';
import type { AssetDocument } from '../domain/asset.js';
import { MediaError } from '../domain/errors.js';

/**
 * DM-15 §11: what Media tells the rest of the platform about an asset, written in the transaction
 * that changes it. No payload names the person in a picture or its uploader (E07).
 */
type Approved = Parameters<typeof AssetApproved.create>[0]['payload'];
type Rejected = Parameters<typeof AssetRejected.create>[0]['payload'];
type Withdrawn = Parameters<typeof AssetWithdrawn.create>[0]['payload'];
type Subject = Pick<Approved, 'usage' | 'subject_kind' | 'subject_id'>;

function subjectOf(asset: AssetDocument): Subject {
  // The asset's own validator holds both to DM-15's vocabularies; the event's schema checks again.
  return {
    usage: asset.usage as Subject['usage'],
    subject_kind: asset.subject_kind as Subject['subject_kind'],
    subject_id: asset.subject_id,
  };
}

const aggregateId = (asset: AssetDocument) => toDisplayId('asset', asset._id as Id<'asset'>);

export function approvedEvent(asset: AssetDocument, context: EventContext): EnvelopeDraft {
  if (asset.cdn_prefix === undefined) throw new MediaError('MEDIA.NOT_APPROVED');
  const profiles = [...new Set((asset.variants ?? []).map(({ profile }) => profile))];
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
  asset: AssetDocument,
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
  asset: AssetDocument,
  reasonCode: Withdrawn['reason_code'],
  context: EventContext,
): EnvelopeDraft {
  return AssetWithdrawn.create({
    aggregateId: aggregateId(asset),
    payload: { ...subjectOf(asset), reason_code: reasonCode },
    context,
  });
}
