import { videoPage } from './video-page.js';
import { imageScope } from './image-scope.js';
import { imageSubjects, type MediaPageContract, type PublicPicture } from '@kalakar/contracts';
import { fromDisplayId, isDisplayId, isUuid, toDisplayId, type Id } from '@kalakar/ids';
import type { Db } from '@kalakar/mongo';
import type { AssetDocument } from '../domain/asset.js';
import type { Library } from '../infrastructure/library.js';

const MOST = 500;
const PROFILE = /^[a-z0-9_]{1,32}$/;
const USAGES = Object.keys(imageSubjects);

/**
 * What the buyer site reads of Media (tasks 1.52–1.55): approved pictures only, by their public
 * copies under `pub/` (DM-15 §07). A picture withdrawn, rejected or waiting for review is never
 * named, and its copy is gone once withdrawn (decision 0040: the BFF stands in for the CDN).
 */
export function mediaPage(db: Db, library: Library, enabled = false): MediaPageContract {
  const assets = db.collection<AssetDocument>('asset');
  return {
    ...(enabled && { videos: videoPage(db, library) }),
    async pictures(query, view) {
      const subjects = [...new Set(query.subjectIds)].filter((id) => isUuid(id)).slice(0, MOST);
      const usages = query.usages.filter((usage) => USAGES.includes(usage));
      if (subjects.length === 0 || usages.length === 0) return [];
      const found = await assets
        .find({
          ...imageScope,
          subject_id: { $in: subjects },
          usage: { $in: usages },
          state: 'approved',
          cdn_prefix: { $exists: true },
          ...(view.includeSynthetic ? {} : { is_synthetic: false }),
        })
        .sort({ published_at: 1, _id: 1 })
        .limit(MOST)
        .toArray();
      return found.map((asset): PublicPicture => ({
        asset: toDisplayId('asset', asset._id as Id<'asset'>),
        usage: asset.usage as PublicPicture['usage'],
        subjectId: asset.subject_id,
        variants: (asset.variants ?? []).map(({ profile, format, width_px, height_px }) => ({
          profile,
          format,
          width: width_px,
          height: height_px,
        })),
        publishedAt: asset.published_at ?? asset.updated_at,
        isSynthetic: asset.is_synthetic,
      }));
    },

    async picture(ref, profile) {
      if (!isDisplayId('asset', ref) || !PROFILE.test(profile)) return null;
      const asset = await assets.findOne({
        ...imageScope,
        _id: fromDisplayId('asset', ref),
        state: 'approved',
      });
      const variant = asset?.variants?.find((v) => v.profile === profile);
      if (asset?.cdn_prefix === undefined || variant === undefined) return null;
      const bytes = await library.get(`${asset.cdn_prefix}${variant.profile}.${variant.format}`);
      if (bytes === null) return null;
      return { contentType: `image/${variant.format === 'jpg' ? 'jpeg' : variant.format}`, bytes };
    },
  };
}
