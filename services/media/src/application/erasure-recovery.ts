import { isDeepStrictEqual } from 'node:util';
import type { Envelope } from '@kalakar/events';
import { isUuidV7 } from '@kalakar/ids';
import type { ServiceMongo } from '@kalakar/mongo';
import type { ReviewAsset } from '../domain/video.js';
import { regions, type ObjectVersion } from '../infrastructure/version-inventory.js';
import {
  erasurePrincipal,
  inventoryKeys,
  remainingVersions,
  validBuckets,
  validRevision,
  type Copies,
} from './erasure-inventory.js';
import type { VideoSession } from './video-uploads.js';
import type { UploadSession } from './uploads.js';

export interface SealedPlan {
  _id: string;
  asset_id: string;
  session_id: string;
  trigger_event_id: string;
  is_synthetic: boolean;
  disposition: 'stored' | 'no_master' | 'unreceived';
  session_version: number;
  objects: readonly ObjectVersion[];
  quarantine_empty_at: Date;
  multipart_closed_at: Date;
  replication_drained_at: Date;
  sealed_at: Date;
  primary_bucket: string;
  replica_bucket: string;
}
type Upload = (UploadSession | VideoSession) & { purge_record_id?: string };
type FencedAsset = ReviewAsset & { fence_id?: string };
interface Evidence {
  plan: SealedPlan;
  upload: Upload;
  asset: FencedAsset | null;
}

function ordered(...dates: (Date | undefined)[]) {
  let last = -Infinity;
  for (const date of dates) {
    if (!(date instanceof Date) || !Number.isFinite(date.getTime()) || date.getTime() < last)
      return false;
    last = date.getTime();
  }
  return true;
}

/** Verify the DM-15 joins explicitly. An invariant report is not a live permission. */
export function checkEvidence(event: Envelope, { plan, upload, asset }: Evidence, now: Date) {
  const principal = erasurePrincipal(event);
  if (
    !['stored', 'no_master', 'unreceived'].includes(plan.disposition) ||
    !isUuidV7(plan._id) ||
    !isUuidV7(plan.session_id) ||
    !isUuidV7(plan.asset_id) ||
    plan.trigger_event_id !== event.event_id ||
    plan.is_synthetic !== event.is_synthetic ||
    upload._id !== plan.session_id ||
    upload.asset_id !== plan.asset_id ||
    upload.is_synthetic !== plan.is_synthetic ||
    upload.fence_id !== plan.trigger_event_id ||
    upload.purge_record_id !== undefined ||
    !upload.depicts_person ||
    upload.likeness_principal_id !== principal ||
    !validRevision(plan.session_version) ||
    upload.version !== plan.session_version ||
    (upload.media_kind !== 'image' && upload.media_kind !== 'video') ||
    !ordered(
      upload.expires_at,
      plan.multipart_closed_at,
      plan.quarantine_empty_at,
      plan.replication_drained_at,
      plan.sealed_at,
      now,
    )
  )
    throw new Error('inconsistent erasure session');
  if (plan.disposition === 'unreceived') {
    if (
      asset ||
      upload.received_at !== undefined ||
      upload.state !== 'expired' ||
      plan.objects.length !== 0 ||
      !ordered(upload.expires_at, upload.expired_at, plan.sealed_at)
    )
      throw new Error('inconsistent unreceived upload');
    return null;
  }
  if (
    upload.state !== 'received' ||
    asset?._id !== plan.asset_id ||
    asset.upload_session_id !== upload._id ||
    asset.fence_id !== plan.trigger_event_id ||
    !asset.depicts_person ||
    asset.likeness_principal_id !== principal ||
    asset.is_synthetic !== plan.is_synthetic ||
    asset.media_kind !== upload.media_kind ||
    asset.uploaded_by !== upload.uploaded_by ||
    asset.subject_id !== upload.subject_id ||
    asset.subject_kind !== upload.subject_kind ||
    asset.usage !== upload.usage ||
    asset.rule_version !== upload.rule_version ||
    !ordered(upload.opened_at, upload.received_at, upload.expires_at) ||
    !ordered(upload.received_at, asset.quarantine_purged_at, plan.quarantine_empty_at) ||
    asset.received_at.getTime() !== upload.received_at?.getTime()
  )
    throw new Error('inconsistent erasure receipt');
  if (plan.disposition === 'no_master') {
    if (
      plan.objects.length !== 0 ||
      asset.state !== 'rejected' ||
      asset.rejection?.stage !== 'intake' ||
      asset.master !== undefined ||
      (asset.media_kind === 'image' ? asset.variants : asset.outputs) !== undefined
    )
      throw new Error('inconsistent intake rejection');
    return null;
  }
  if (
    asset.master?.key !== 'master/' + asset._id ||
    !['filed', 'withdrawn', 'awaiting_review', 'rejected'].includes(asset.state) ||
    (asset.state === 'rejected' &&
      asset.rejection?.stage !== 'gate' &&
      asset.rejection?.stage !== 'review') ||
    (asset.published_at !== undefined && asset.state !== 'withdrawn')
  )
    throw new Error('inconsistent stored asset');
  const keys = new Set(plan.objects.map((o) => o.key));
  for (const key of inventoryKeys(asset)) {
    if (!keys.has(key)) throw new Error('missing sealed file');
  }
  return asset;
}

/** Internal read-only recovery check. No event handling, writes, locks or completion claim. */
export async function inspectErasure(
  mongo: ServiceMongo,
  event: Envelope,
  assetId: string,
  copies: Copies,
  now = new Date(),
) {
  if (!isUuidV7(assetId)) throw new Error('invalid erasure asset');
  const { db } = mongo;
  const snapshot = () =>
    mongo.transaction(async (session) => {
      const plan = await db
        .collection<SealedPlan>('purge_plan')
        .findOne({ asset_id: assetId }, { session });
      if (
        !plan ||
        (await db
          .collection('purge_record')
          .findOne({ asset_id: assetId }, { session, projection: { _id: 1 } }))
      )
        throw new Error('no pending erasure plan');
      const upload = await db
        .collection<Upload>('upload_session')
        .findOne({ _id: plan.session_id }, { session });
      if (!upload) throw new Error('missing erasure session');
      // A stray receipt linked by the upload alone also rules out 'unreceived'.
      const matches = await db
        .collection<FencedAsset>('asset')
        .find({ $or: [{ _id: assetId }, { upload_session_id: plan.session_id }] }, { session })
        .limit(2)
        .toArray();
      if (matches.length > 1) throw new Error('ambiguous erasure receipt');
      return { plan, upload, asset: matches[0] ?? null };
    });
  const before = await snapshot();
  const stored = checkEvidence(event, before, now);
  const { plan } = before;
  const buckets = { 'ap-south-1': plan.primary_bucket, 'ap-south-2': plan.replica_bucket };
  if (
    !validBuckets(plan.primary_bucket, plan.replica_bucket) ||
    regions.some((r) => buckets[r] !== copies[r].bucket)
  )
    throw new Error('inventory destination changed');
  // Storage I/O stays outside retryable MongoDB snapshot transactions.
  let remaining = 0;
  if (stored) {
    remaining = (
      await remainingVersions(
        {
          trigger: plan.trigger_event_id,
          asset: assetId,
          revision: stored.version,
          buckets,
          objects: plan.objects,
        },
        copies,
      )
    ).length;
  } else {
    for (const region of regions) {
      if ((await copies[region].versions(assetId)).length !== 0)
        throw new Error('unexpected stored media');
    }
  }
  if (!isDeepStrictEqual(before, await snapshot())) throw new Error('erasure evidence changed');
  return { disposition: plan.disposition, remaining };
}
