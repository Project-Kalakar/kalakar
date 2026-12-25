import { createHash } from 'node:crypto';
import type { MediaAssetView, MediaReviewDecision } from '@kalakar/contracts';
import type { ServiceMongo } from '@kalakar/mongo';
import type { Authority } from '@kalakar/permissions';
import { MediaError } from '../domain/errors.js';
import { clipFiles, clipScope, videoGates, type VideoAsset } from '../domain/video.js';
import type { Cdn } from '../infrastructure/cdn.js';
import type { Library } from '../infrastructure/library.js';
import { approvedEvent } from '../events/asset-events.js';
import { move } from './machine.js';
import { videoEligibility } from './video-intake.js';

interface Grant {
  _id: string;
  decision: string;
  updated_at: Date;
  vault_consent_seq: number;
  notice_version: number;
}
interface Deps {
  mongo: ServiceMongo;
  library: Library;
  cdn: Cdn;
}
export type VideoReview = ReturnType<typeof videoReview>;

// One host owns the synthetic queue. Share this serial section across publication,
// the consent consumer and staff takedown, including their storage calls.
export function videoReview({ mongo, library, cdn }: Deps) {
  let last = Promise.resolve();
  function serial<T>(task: () => Promise<T>) {
    const next = last.then(task);
    last = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
  const eligible = videoEligibility(mongo.db);
  const grants = mongo.db.collection<Grant>('likeness_consent');
  const assets = mongo.db.collection<VideoAsset>('asset');

  async function check(asset: VideoAsset) {
    const row = await eligible(asset);
    const { outputs, master, video } = asset;
    if (
      !master ||
      !outputs ||
      !video ||
      asset.state !== 'awaiting_review' ||
      !asset.is_synthetic ||
      video.source_bytes !== row.declared_bytes ||
      video.limits.detector_version !== row.video.detector_version ||
      video.limits.min_short_edge_px !== row.video.min_short_edge_px ||
      video.limits.max_duration_ms !== row.video.max_duration_ms ||
      video.limits.max_bytes !== row.video.max_bytes ||
      videoGates(master, video).some((g) => g.outcome !== 'passed') ||
      asset.gate_results?.length !== 3 ||
      asset.gate_results.some((g) => g.outcome !== 'passed')
    )
      throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
    let grant: Grant | null = null;
    if (asset.depicts_person) {
      grant = await grants.findOne({
        _id: asset.likeness_principal_id ?? '',
        decision: 'granted',
        updated_at: { $lte: row.opened_at },
      });
      if (!grant) throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
    }
    return { outputs, grant };
  }

  async function preview(asset: VideoAsset): Promise<MediaAssetView['preview']> {
    if (asset.state !== 'awaiting_review') return null;
    try {
      const {
        outputs: { hd },
      } = await check(asset);
      if (hd.key !== 'variant/' + asset._id + '/720p.mp4') return null;
      const stored = await library.head(hd.key);
      if (
        stored?.bytes !== hd.bytes ||
        stored.contentType !== 'video/mp4' ||
        !stored.metadata['sha256']
      )
        return null;
      const seconds = 600;
      const expiresAt = new Date(Date.now() + seconds * 1000).toISOString();
      return {
        url: await library.signGet(hd.key, seconds),
        width: hd.width_px,
        height: hd.height_px,
        expiresAt,
      };
    } catch (error) {
      // Keep the rest of the queue usable and allow a refusal when consent has lapsed.
      if (error instanceof MediaError) return null;
      throw error;
    }
  }
  async function remove(id: string) {
    const prefix = 'pub/' + id + '/';
    for (const file of clipFiles) await library.unpublish(prefix + file);
    return cdn.invalidate(prefix);
  }

  async function approve(
    asset: VideoAsset,
    decision: Extract<MediaReviewDecision, { decision: 'approve' }>,
    authority: Authority,
  ): Promise<VideoAsset> {
    if (!decision.audioReviewed) throw new MediaError('MEDIA.AUDIO_REVIEW_REQUIRED');
    const { outputs, grant } = await check(asset);
    const prefix = 'pub/' + asset._id + '/';
    const files = clipFiles.map((file, i) => ({
      file,
      variant: i === 0 ? outputs.hd : i === 1 ? outputs.sd : outputs.poster,
      contentType: i === 2 ? 'image/jpeg' : 'video/mp4',
    }));
    const verified = new Map<string, string>();
    for (const { file, variant, contentType } of files) {
      if (
        variant.key !== 'variant/' + asset._id + '/' + file ||
        variant.is_watermarked !== (asset.usage === 'work_in_progress')
      )
        throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
      const head = await library.head(variant.key);
      if (head?.bytes !== variant.bytes || head.contentType !== contentType)
        throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
      const bytes = await library.get(variant.key);
      const digest = head.metadata['sha256'];
      if (
        !digest ||
        bytes?.length !== variant.bytes ||
        createHash('sha256').update(bytes).digest('hex') !== digest
      )
        throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
      verified.set(file, digest);
    }
    try {
      for (const { file, variant, contentType } of files) {
        await library.publish(variant.key, prefix + file);
        const copy = await library.head(prefix + file);
        if (
          copy?.bytes !== variant.bytes ||
          copy.contentType !== contentType ||
          copy.metadata['sha256'] !== verified.get(file)
        )
          throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
      }
      const { grant: current } = await check(asset);
      if (
        grant?.vault_consent_seq !== current?.vault_consent_seq ||
        grant?.notice_version !== current?.notice_version
      )
        throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
      const now = new Date();
      const next: VideoAsset = {
        ...asset,
        state: 'approved',
        review: { decided_by: authority.context.actor, decided_at: now },
        audio_reviewed: true,
        cdn_prefix: prefix,
        published_at: now,
        updated_at: now,
        version: asset.version + 1,
        ...(grant && {
          likeness_consent: {
            vault_consent_seq: grant.vault_consent_seq,
            notice_version: grant.notice_version,
            checked_at: now,
          },
        }),
      };
      if (
        !(await move(
          mongo,
          authority,
          asset,
          next,
          'video_approved',
          { state: 'approved', audio_reviewed: 'true' },
          approvedEvent(next, authority.context),
        ))
      )
        throw new MediaError('MEDIA.ASSET_CHANGED');
      return next;
    } catch (error) {
      // A reply can fail after the transaction commits. Keep an actual approval.
      if (!(await assets.findOne({ ...clipScope, _id: asset._id, state: 'approved' })))
        await remove(asset._id);
      throw error;
    }
  }
  return { serial, approve, preview, remove };
}
