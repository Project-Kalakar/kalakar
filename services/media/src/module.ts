import type { S3ClientConfig } from '@aws-sdk/client-s3';
import {
  ACCESS,
  MEDIA_DESK,
  MEDIA_PAGE,
  STAFF,
  environment,
  type KalakarModule,
} from '@kalakar/contracts';
import { createMongo } from '@kalakar/mongo';
import { mongoSource } from '@kalakar/outbox';
import { intake } from './application/intake.js';
import { intakeRules } from './application/intake-rules.js';
import { mediaPage } from './application/page.js';
import { review } from './application/review.js';
import { withdrawal } from './application/withdrawal.js';
import { videoReview } from './application/video-review.js';
import { videoIntake } from './application/video-intake.js';
import { videoUploads, videoTestMode } from './application/video-uploads.js';
import { uploads } from './application/uploads.js';
import { MediaError } from './domain/errors.js';
import { MEDIA_AUDIT_ACTIONS } from './events/audit-actions.js';
import { standInCdn } from './infrastructure/cdn.js';
import { images } from './infrastructure/images.js';
import { library } from './infrastructure/library.js';
import { quarantine } from './infrastructure/quarantine.js';

/** SVC-07 · DM-15. Without its database it is off, which its health says; in production only on purpose. */
export const MEDIA: KalakarModule = {
  folder: 'services/media',
  auditActions: MEDIA_AUDIT_ACTIONS,
  async start({ env, contracts, provide }) {
    const uri = env['MEDIA_MONGODB_URI']?.trim();
    if (!uri) {
      // Forgotten in production, it would refuse every photograph and look healthy.
      if (environment(env) === 'production' && env['MEDIA_OFF'] !== 'true') {
        throw new MediaError('MEDIA.NOT_CONFIGURED');
      }
      const unavailable = () => Promise.reject(new MediaError('MEDIA.NOT_CONFIGURED'));
      provide(MEDIA_DESK, {
        requestIntakeRule: unavailable,
        publishIntakeRule: unavailable,
        videoUpload: unavailable,
        openUpload: unavailable,
        confirmUpload: unavailable,
        reviewCounts: unavailable,
        reviewQueue: unavailable,
        readReviewVideo: () => Promise.resolve(null),
        viewAsset: unavailable,
        decideAsset: unavailable,
        withdrawAsset: unavailable,
        currentIntakeRule: unavailable,
        myUploads: unavailable,
      });
      provide(MEDIA_PAGE, {
        pictures: () => Promise.resolve([]),
        picture: () => Promise.resolve(null),
      });
      return { health: [{ name: 'media', off: true, check: () => Promise.resolve() }] };
    }
    const bucket = env['MEDIA_QUARANTINE_BUCKET']?.trim();
    const mediaBucket = env['MEDIA_BUCKET']?.trim();
    const region = env['MEDIA_S3_REGION']?.trim();
    if (!bucket || !mediaBucket || !region) throw new MediaError('MEDIA.STORAGE_NOT_CONFIGURED');
    if (bucket === mediaBucket) throw new MediaError('MEDIA.QUARANTINE_NOT_SEPARATE');
    const settings = storageSettings(env, region);
    const links = linkSettings(env, settings);
    // Decision 0040: no CDN until hosting (1.65). Production waits for a real one.
    if (environment(env) === 'production') throw new MediaError('MEDIA.CDN_NOT_CONFIGURED');
    const cdn = standInCdn();
    const mongo = createMongo({ uri, database: 'kalakar_media' });
    const storage = quarantine(bucket, settings, links);
    const stored = library(mediaBucket, settings, links);
    const checkDatabase = async () => {
      const invariant = await mongo.db
        .collection('invariant')
        .findOne({}, { projection: { _id: 1 } });
      if (invariant === null) throw new MediaError('MEDIA.SCHEMA_NOT_APPLIED');
    };
    try {
      await Promise.all([checkDatabase(), storage.check(), stored.check()]);
    } catch (error) {
      storage.close();
      stored.close();
      await mongo.close();
      throw error;
    }
    const access = () => contracts.resolve(ACCESS);
    const { expire, ...uploadCommands } = uploads({ mongo, storage, access });
    const enabled = videoTestMode(env);
    const { videoUpload, expireVideos } = videoUploads({ mongo, storage, access, enabled });
    const clips = videoIntake({ mongo, storage, library: stored });
    const pipeline = intake({ mongo, quarantine: storage, library: stored, images: images() });
    const clipDesk = enabled ? { videos: videoReview({ mongo, library: stored, cdn }) } : {};
    const { likeness, ...withdrawals } = withdrawal({
      mongo,
      library: stored,
      cdn,
      access,
      ...clipDesk,
    });
    provide(MEDIA_DESK, {
      ...uploadCommands,
      videoUpload,
      ...intakeRules(mongo, access, () => contracts.resolve(STAFF), enabled),
      ...review({ mongo, library: stored, access, ...clipDesk }),
      ...withdrawals,
    });
    provide(MEDIA_PAGE, mediaPage(mongo.db, stored, enabled));
    return {
      outboxes: [mongoSource('media', mongo.db)],
      consumers: [likeness],
      jobs: [
        {
          name: 'media-upload-expiry',
          every: { kind: 'interval', ms: 60_000 },
          run: async () => {
            try {
              await expire();
            } finally {
              await expireVideos();
            }
          },
        },
        ...(enabled
          ? [
              {
                name: 'media-video-intake',
                every: { kind: 'interval' as const, ms: 10000 },
                run: clips.processOne,
              },
            ]
          : []),
        { name: 'media-intake', every: { kind: 'interval', ms: 10_000 }, run: pipeline.process },
        {
          name: 'media-quarantine-sweep',
          every: { kind: 'interval', ms: 300_000 },
          async run() {
            await pipeline.sweep();
            if (enabled) await clips.sweep();
          },
        },
      ],
      health: [
        { name: 'media', check: checkDatabase },
        { name: 'media-quarantine', check: storage.check },
        { name: 'media-library', check: stored.check },
      ],
      async stop() {
        storage.close();
        stored.close();
        await mongo.close();
      },
    };
  },
};

function storageSettings(
  env: Readonly<Record<string, string | undefined>>,
  region: string,
): S3ClientConfig {
  const endpoint = env['MEDIA_S3_ENDPOINT']?.trim();
  if (!endpoint) return { region };
  if (environment(env) === 'production') throw new MediaError('MEDIA.STORAGE_ENDPOINT_REFUSED');
  const accessKeyId = env['MEDIA_S3_ACCESS_KEY_ID'];
  const secretAccessKey = env['MEDIA_S3_SECRET_ACCESS_KEY'];
  if (!accessKeyId || !secretAccessKey) throw new MediaError('MEDIA.STORAGE_NOT_CONFIGURED');
  return { region, endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } };
}

/**
 * Development only: the storage address written into the links a browser opens (an upload, a
 * reviewer's view), when Media itself reaches storage by another, as compose's `minio:9000`
 * (decision 0095). Refused in production and with no storage address of its own, as AWS has one.
 */
function linkSettings(
  env: Readonly<Record<string, string | undefined>>,
  settings: S3ClientConfig,
): S3ClientConfig {
  const endpoint = env['MEDIA_S3_LINK_ENDPOINT']?.trim();
  if (!endpoint) return settings;
  if (environment(env) === 'production' || settings.endpoint === undefined) {
    throw new MediaError('MEDIA.STORAGE_ENDPOINT_REFUSED');
  }
  return { ...settings, endpoint };
}
