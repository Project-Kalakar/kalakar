import { imageScope } from './image-scope.js';
import {
  mediaAssetLookup,
  mediaReviewDecision,
  type MediaAssetView,
  type MediaContract,
} from '@kalakar/contracts';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import type { Collection, ServiceMongo } from '@kalakar/mongo';
import {
  authorise,
  NotPermitted,
  type AccessContract,
  type Authority,
  type Caller,
} from '@kalakar/permissions';
import type { AssetDocument } from '../domain/asset.js';
import { MediaError } from '../domain/errors.js';
import type { Library } from '../infrastructure/library.js';
import { approvedEvent, rejectedEvent } from '../events/asset-events.js';
import { move } from './machine.js';

/** How long a reviewer's link to a private variant lives. */
const PREVIEW_SECONDS = 600;
const QUEUE_LIMIT = 50;
const SHOWN = ['awaiting_review', 'approved', 'filed', 'withdrawn'];

interface LikenessConsent {
  _id: string;
  decision: 'granted' | 'withdrawn';
  vault_consent_seq: number;
  notice_version: number;
}

interface ReviewDeps {
  readonly mongo: ServiceMongo;
  readonly library: Library;
  readonly access: () => AccessContract;
}

/** DM-15 §08: a second person decides what a buyer sees, and approval publishes it. */
/** An asset the caller may see: test accounts and real people never see each other's. */
export async function findAsset(
  assets: Collection<AssetDocument>,
  assetRef: string,
  authority: Authority,
): Promise<AssetDocument> {
  let id: Id<'asset'>;
  try {
    id = fromDisplayId('asset', mediaAssetLookup.parse({ assetRef }).assetRef);
  } catch {
    throw new MediaError('MEDIA.UNKNOWN_ASSET');
  }
  const asset = await assets.findOne({ ...imageScope, _id: id });
  if (asset?.is_synthetic !== authority.context.isSynthetic) {
    throw new MediaError('MEDIA.UNKNOWN_ASSET');
  }
  return asset;
}

/** What the console is shown of an asset, with a short-lived link to see it by. */
export async function viewOf(library: Library, asset: AssetDocument): Promise<MediaAssetView> {
  const largest = (asset.variants ?? [])
    .filter(({ format }) => format === 'jpeg')
    .toSorted((a, b) => b.width_px * b.height_px - a.width_px * a.height_px)[0];
  const preview =
    largest === undefined || !SHOWN.includes(asset.state)
      ? null
      : {
          url: await library.signGet(largest.key, PREVIEW_SECONDS),
          width: largest.width_px,
          height: largest.height_px,
          expiresAt: new Date(Date.now() + PREVIEW_SECONDS * 1000).toISOString(),
        };
  return {
    assetRef: toDisplayId('asset', asset._id as Id<'asset'>),
    usage: asset.usage as MediaAssetView['usage'],
    subjectId: asset.subject_id,
    depictsPerson: asset.depicts_person,
    uploadedBy: asset.uploaded_by,
    ruleVersion: asset.rule_version,
    state: asset.state,
    receivedAt: asset.received_at.toISOString(),
    arrivedWithLocation: asset.sanitisation?.arrived_with_location ?? null,
    gates: (asset.gate_results ?? []).map((result) => ({
      gate: result.gate,
      outcome: result.outcome,
      measured: 'measured' in result ? result.measured : null,
      threshold: 'threshold' in result ? result.threshold : null,
    })),
    rejection:
      asset.rejection === undefined
        ? null
        : {
            stage: asset.rejection.stage,
            reasonCodes: asset.rejection.reason_codes,
            decidedBy: asset.rejection.decided_by,
          },
    review:
      asset.review === undefined
        ? null
        : {
            decidedBy: asset.review.decided_by,
            decidedAt: asset.review.decided_at.toISOString(),
          },
    publishedAt: asset.published_at?.toISOString() ?? null,
    preview,
  };
}

export function review({
  mongo,
  library,
  access,
}: ReviewDeps): Pick<
  MediaContract,
  'reviewCounts' | 'reviewQueue' | 'viewAsset' | 'decideAsset' | 'myUploads'
> {
  const assets = mongo.db.collection<AssetDocument>('asset');
  const likeness = mongo.db.collection<LikenessConsent>('likeness_consent');

  return {
    async myUploads(caller) {
      const authority = await authorise(access(), { caller, permission: 'media.upload' });
      const { actor, isSynthetic } = authority.context;
      // By the sessions' own index on the uploader; an asset exists once its upload was received.
      const sessions = await mongo.db
        .collection<{ asset_id: string; uploaded_by: string; opened_at: Date }>('upload_session')
        .find({ ...imageScope, uploaded_by: actor, state: 'received', is_synthetic: isSynthetic })
        .sort({ opened_at: -1 })
        .limit(QUEUE_LIMIT)
        .project<{ asset_id: string }>({ asset_id: 1 })
        .toArray();
      const order = sessions.map(({ asset_id }) => asset_id);
      const found = await assets.find({ ...imageScope, _id: { $in: order } }).toArray();
      found.sort((a, b) => order.indexOf(a._id) - order.indexOf(b._id));
      return Promise.all(found.map((asset) => viewOf(library, asset)));
    },
    async reviewCounts(caller) {
      const { context } = await authorise(access(), { caller, permission: 'media.review' });
      const [counts] = await assets
        .aggregate<{ waiting: number; own: number }>([
          {
            $match: { ...imageScope, state: 'awaiting_review', is_synthetic: context.isSynthetic },
          },
          {
            $group: {
              _id: null,
              waiting: { $sum: 1 },
              own: { $sum: { $cond: [{ $eq: ['$uploaded_by', context.actor] }, 1, 0] } },
            },
          },
        ])
        .toArray();
      return { waiting: counts?.waiting ?? 0, own: counts?.own ?? 0 };
    },
    async reviewQueue(caller) {
      const authority = await authorise(access(), { caller, permission: 'media.review' });
      const waiting = await assets
        .find({
          ...imageScope,
          state: 'awaiting_review',
          is_synthetic: authority.context.isSynthetic,
        })
        .sort({ received_at: 1 })
        .limit(QUEUE_LIMIT)
        .toArray();
      return Promise.all(waiting.map((asset) => viewOf(library, asset)));
    },

    async viewAsset(caller, assetRef) {
      const reviewer = await authorise(access(), { caller, permission: 'media.review' }).catch(
        (error: unknown) => {
          if (error instanceof NotPermitted) return null;
          throw error;
        },
      );
      // Not a reviewer: the person who uploaded it may follow it, and nobody else.
      const authority =
        reviewer ?? (await authorise(access(), { caller, permission: 'media.upload' }));
      const asset = await findAsset(assets, assetRef, authority);
      if (reviewer === null && asset.uploaded_by !== authority.context.actor) {
        throw new MediaError('MEDIA.UNKNOWN_ASSET');
      }
      return viewOf(library, asset);
    },

    async decideAsset(caller: Caller, input) {
      const decision = mediaReviewDecision.parse(input);
      const authority = await authorise(access(), { caller, permission: 'media.review' });
      const asset = await findAsset(assets, decision.assetRef, authority);
      const { actor } = authority.context;
      if (asset.state !== 'awaiting_review') throw new MediaError('MEDIA.NOT_AWAITING_REVIEW');
      // DM-15 N39, N40: review is a person, and never the one who uploaded the picture.
      if (!isDisplayId('user', actor)) throw new MediaError('MEDIA.REVIEWER_NOT_A_PERSON');
      if (asset.uploaded_by === actor) throw new MediaError('MEDIA.REVIEWER_IS_UPLOADER');
      const now = new Date();
      const common = { ...asset, version: asset.version + 1, updated_at: now };

      if (decision.decision === 'reject') {
        const codes = [...new Set(decision.reasonCodes)];
        const next: AssetDocument = {
          ...common,
          state: 'rejected',
          rejection: { stage: 'review', reason_codes: codes, decided_by: actor, decided_at: now },
        };
        const moved = await move(
          mongo,
          authority,
          asset,
          next,
          'rejected',
          {
            state: 'rejected',
            'rejection.stage': 'review',
            'rejection.reason_codes': codes.join(' '),
          },
          rejectedEvent(next, 'review', codes, authority.context),
        );
        if (!moved) throw new MediaError('MEDIA.ASSET_CHANGED');
        return viewOf(library, next);
      }

      // DM-15 §09: a picture of a person is approved only on their likeness consent, pinned here.
      let consent: AssetDocument['likeness_consent'];
      if (asset.depicts_person) {
        const mirrored = await likeness.findOne({ _id: asset.likeness_principal_id ?? '' });
        if (mirrored?.decision !== 'granted') throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
        consent = {
          vault_consent_seq: mirrored.vault_consent_seq,
          notice_version: mirrored.notice_version,
          checked_at: now,
        };
      }
      const prefix = `pub/${asset._id}/`;
      const copies = (asset.variants ?? []).map(({ key, profile, format }) => ({
        from: key,
        to: `${prefix}${profile}.${format}`,
      }));
      if (copies.length === 0) throw new MediaError('MEDIA.NOTHING_TO_PUBLISH');
      // Published first, recorded second: a public path never names a file that is not there.
      for (const { from, to } of copies) await library.publish(from, to);
      const next: AssetDocument = {
        ...common,
        state: 'approved',
        review: { decided_by: actor, decided_at: now },
        cdn_prefix: prefix,
        published_at: now,
        ...(consent === undefined ? {} : { likeness_consent: consent }),
      };
      const moved = await move(
        mongo,
        authority,
        asset,
        next,
        'approved',
        { state: 'approved' },
        approvedEvent(next, authority.context),
      );
      if (!moved) {
        // Another reviewer was first. The copies stay only if that decision was an approval.
        const current = await assets.findOne({ _id: asset._id }, { projection: { state: 1 } });
        if (current?.state !== 'approved') {
          for (const { to } of copies) await library.unpublish(to);
        }
        throw new MediaError('MEDIA.ASSET_CHANGED');
      }
      return viewOf(library, next);
    },
  };
}
