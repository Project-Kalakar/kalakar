import { fromDisplayId, isDisplayId, isUuid, toDisplayId, type Id } from '@kalakar/ids';
import type { MediaPageContract, PublicVideo } from '@kalakar/contracts';
import type { Db } from '@kalakar/mongo';
import { clipScope, type VideoAsset } from '../domain/video.js';
import type { Library } from '../infrastructure/library.js';
import { videoEligibility } from './video-intake.js';
import { MediaError } from '../domain/errors.js';

type Playback = NonNullable<MediaPageContract['videos']>;
type Part = Parameters<Playback['read']>[1];
const outputFiles = { '720p': '720p.mp4', '480p': '480p.mp4', poster: 'poster.jpeg' } as const;

// Application copies only. Approval, receipt, pinned grant and scope must still
// agree on each read, even if a page listed this asset a moment earlier.
export function videoPage(db: Db, library: Library): Playback {
  const assets = db.collection<VideoAsset>('asset');
  const eligible = videoEligibility(db);
  async function visible(asset: VideoAsset): Promise<PublicVideo | null> {
    const { outputs, video } = asset;
    if (
      asset.state !== 'approved' ||
      !asset.audio_reviewed ||
      !asset.review ||
      !asset.is_synthetic ||
      !outputs ||
      !video ||
      asset.cdn_prefix !== 'pub/' + asset._id + '/' ||
      asset.uploaded_by === asset.review.decided_by
    )
      return null;
    try {
      await eligible(asset);
    } catch (error) {
      if (error instanceof MediaError) return null;
      throw error;
    }
    if (asset.depicts_person) {
      const pin = asset.likeness_consent;
      if (
        !pin ||
        !(await db
          .collection<{
            _id: string;
            decision: string;
            vault_consent_seq: number;
            notice_version: number;
            updated_at: Date;
          }>('likeness_consent')
          .findOne({
            _id: asset.likeness_principal_id ?? '',
            decision: 'granted',
            vault_consent_seq: pin.vault_consent_seq,
            notice_version: pin.notice_version,
            updated_at: { $lte: pin.checked_at },
          }))
      )
        return null;
    }
    const marked = asset.usage === 'work_in_progress';
    if (Object.values(outputs).some((o) => o.is_watermarked !== marked)) return null;
    return {
      asset: toDisplayId('asset', asset._id as Id<'asset'>),
      subjectId: asset.subject_id,
      usage: asset.usage,
      depictsPerson: asset.depicts_person,
      width: outputs.hd.width_px,
      height: outputs.hd.height_px,
      durationMs: video.master.duration_ms,
      hasAudio: video.master.audio_codec === 'aac',
      sizes: { '720p': outputs.hd.bytes, '480p': outputs.sd.bytes, poster: outputs.poster.bytes },
    };
  }
  async function find(ref: string, view: { includeSynthetic: boolean }) {
    if (!view.includeSynthetic || !isDisplayId('asset', ref)) return null;
    const asset = await assets.findOne({
      ...clipScope,
      _id: fromDisplayId('asset', ref),
      state: 'approved',
    });
    return asset ? visible(asset) : null;
  }
  return {
    find,
    async list(subjectId, usage, view) {
      if (!view.includeSynthetic || !isUuid(subjectId)) return [];
      const found = await assets
        .find({ ...clipScope, subject_id: subjectId, usage, state: 'approved' })
        .sort({ published_at: 1, _id: 1 })
        .limit(50)
        .toArray();
      const items: PublicVideo[] = [];
      for (const asset of found) {
        const item = await visible(asset);
        if (item) items.push(item);
      }
      return items;
    },
    async read(ref, part: Part, start, end, view) {
      if (!Object.hasOwn(outputFiles, part)) return null;
      const video = await find(ref, view);
      if (
        !video ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start > end ||
        end >= video.sizes[part]
      )
        return null;
      const key = 'pub/' + fromDisplayId('asset', ref) + '/' + outputFiles[part];
      const info = await library.head(key);
      const type = part === 'poster' ? 'image/jpeg' : 'video/mp4';
      if (info?.bytes !== video.sizes[part] || info.contentType !== type) return null;
      const bytes = await library.range(key, start, end);
      if (bytes?.length !== end - start + 1 || !(await find(ref, view))) return null;
      return bytes;
    },
  };
}
