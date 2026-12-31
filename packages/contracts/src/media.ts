import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { contract } from './registry.js';

const positiveInt = z.int().min(1).max(2147483647);
const utc = z.iso.datetime();
const uuidV7 = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const detector = z.string().regex(/^[a-z][a-z0-9_.-]{0,79}$/);
const basisPointGate = z.strictObject({
  threshold: z.int().min(0).max(10000),
  detectorVersion: detector,
});
const variant = z.strictObject({
  profile: z.enum(['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide']),
  longEdgePx: positiveInt,
});

export const mediaIntakeTerms = z.strictObject({
  version: positiveInt,
  sessionLifetimeSeconds: z.int().min(1).max(604800),
  maxImageBytes: positiveInt,
  maxDocumentBytes: positiveInt,
  video: z
    .strictObject({
      minShortEdgePx: positiveInt,
      maxDurationMs: positiveInt,
      maxBytes: positiveInt,
      detectorVersion: detector,
    })
    .optional(),
  gates: z.strictObject({
    resolution: z.strictObject({ threshold: positiveInt, detectorVersion: detector }).optional(),
    blur: basisPointGate.optional(),
    background: basisPointGate.optional(),
    colour_cast: basisPointGate.optional(),
    aspect: basisPointGate
      .extend({
        allowedRatios: z.array(z.strictObject({ w: positiveInt, h: positiveInt })).min(1),
      })
      .optional(),
  }),
  variantProfiles: z.array(variant).min(1).max(6),
});

export const imageSubjects = {
  piece_primary: 'piece',
  work_in_progress: 'piece',
  banner: 'banner',
  artisan_portrait: 'artisan',
  condition_note: 'piece',
  qc_finding: 'piece',
  delivery_receipt: 'corporate_order',
  corporate_logo: 'hamper_definition',
  applicant_work: 'applicant',
  support_attachment: 'ticket',
} as const;

export const mediaUploadRequest = z.strictObject({
  uploadId: uuidV7,
  usage: z.enum(Object.keys(imageSubjects) as (keyof typeof imageSubjects)[]),
  subjectId: uuidV7,
  depictsPerson: z.boolean(),
  likenessPrincipalId: uuidV7.optional(),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/heic', 'image/webp']),
  bytes: positiveInt,
});

export const mediaUploadLookup = z.strictObject({ uploadId: uuidV7 });
export const mediaUploadState = z.strictObject({
  uploadId: uuidV7,
  assetRef: z.string().regex(/^asset_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  state: z.enum(['open', 'received', 'expired']),
  ruleVersion: positiveInt,
  expiresAt: utc,
});
export const mediaUploadTicket = mediaUploadState.extend({
  upload: z
    .strictObject({
      url: z.url({ protocol: /^https?$/ }),
      headers: z.strictObject({ 'Content-Type': z.string(), 'If-None-Match': z.literal('*') }),
    })
    .nullable(),
});

// Multipart identifiers and ETags belong to storage. Callers supply only the session.
export const videoUploadCommand = z.discriminatedUnion('action', [
  mediaUploadRequest.extend({
    action: z.literal('open'),
    usage: z.enum(['piece_video', 'artisan_at_work', 'work_in_progress']),
    contentType: z.enum(['video/mp4', 'video/quicktime']),
  }),
  mediaUploadLookup.extend({ action: z.literal('part'), partNumber: positiveInt }),
  mediaUploadLookup.extend({ action: z.literal('complete') }),
  mediaUploadLookup.extend({ action: z.literal('abort') }),
]);
export const videoUploadResult = mediaUploadState.extend({
  state: z.enum(['open', 'received', 'expired', 'cancelled']),
  part: z
    .strictObject({
      partNumber: positiveInt,
      offset: z.int().nonnegative(),
      bytes: positiveInt,
      url: z.url({ protocol: /^https?$/ }),
    })
    .nullable(),
});
export type VideoUploadCommand = z.infer<typeof videoUploadCommand>;
export type VideoUploadResult = z.infer<typeof videoUploadResult>;

export const mediaIntakeApproval = z.strictObject({ requestId: uuidV7, expiresAt: utc });
/** The rule in force: its terms, when it took effect, and the two people who made it. */
export const mediaIntakeRuleView = z
  .strictObject({
    terms: mediaIntakeTerms,
    effectiveFrom: utc,
    requestedBy: z.string(),
    approvedBy: z.string(),
  })
  .nullable();
export const mediaIntakePublished = z.strictObject({ version: positiveInt, effectiveFrom: utc });
export const mediaIntakeProposal = z.strictObject({
  terms: mediaIntakeTerms,
  justification: z.string().trim().min(10).max(500),
});
export const mediaIntakePublication = z.strictObject({
  terms: mediaIntakeTerms,
  approvalId: uuidV7,
});

const assetRef = z.string().regex(/^asset_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const gateName = z.enum([
  'resolution',
  'blur',
  'background',
  'colour_cast',
  'aspect',
  'duration',
  'size',
]);

/** DM-15 §06: what a reviewer may reject for, its own four and every gate's. */
export const MEDIA_REVIEW_CODES = [
  'MEDIA.WRONG_SUBJECT',
  'MEDIA.UNCONSENTED_PERSON',
  'MEDIA.LOCATION_VISIBLE',
  'MEDIA.MISREPRESENTS_OBJECT',
  'MEDIA.RESOLUTION_BELOW_FLOOR',
  'MEDIA.BLURRED',
  'MEDIA.BACKGROUND_INCONSISTENT',
  'MEDIA.COLOUR_CAST',
  'MEDIA.ASPECT_RATIO_OUT_OF_RANGE',
  'MEDIA.AUDIBLE_NAME',
  'MEDIA.AUDIBLE_LOCATION',
  'MEDIA.UNCONSENTED_VOICE',
] as const;

export const mediaAssetLookup = z.strictObject({ assetRef });
export const mediaReviewDecision = z.discriminatedUnion('decision', [
  z.strictObject({
    assetRef,
    decision: z.literal('approve'),
    audioReviewed: z.literal(true).optional(),
  }),
  z.strictObject({
    assetRef,
    decision: z.literal('reject'),
    reasonCodes: z.array(z.enum(MEDIA_REVIEW_CODES)).min(1).max(MEDIA_REVIEW_CODES.length),
  }),
]);
/** DM-15 §06: staff withdraw a picture that was replaced or taken down; consent is the vault's. */
export const mediaWithdrawal = z.strictObject({
  assetRef,
  reasonCode: z.enum(['MEDIA.REPLACED', 'MEDIA.TAKEDOWN']),
});
export const REVIEW_VIDEO_PATH = '/media/review/video';
export const reviewVideoQuery = z.strictObject({ ticket: z.uuidv4() });
export const reviewVideoUrl = z
  .string()
  .regex(
    /^\/api\/admin\/media\/review\/video\?ticket=[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
export const mediaAssetView = z
  .strictObject({
    assetRef,
    usage: mediaUploadRequest.shape.usage.or(z.enum(['piece_video', 'artisan_at_work'])),
    video: z
      .strictObject({
        durationMs: positiveInt.nullable(),
        hasAudio: z.boolean().nullable(),
        audioReviewed: z.boolean(),
      })
      .optional(),
    subjectId: uuidV7,
    depictsPerson: z.boolean(),
    uploadedBy: z.string(),
    ruleVersion: positiveInt,
    state: z.enum([
      'received',
      'sanitised',
      'rejected',
      'awaiting_review',
      'approved',
      'filed',
      'withdrawn',
      'erased',
    ]),
    receivedAt: utc,
    /** Only whether the upload carried coordinates, never where (DM-15 §07). */
    arrivedWithLocation: z.boolean().nullable(),
    gates: z.array(
      z.strictObject({
        gate: gateName,
        outcome: z.enum(['passed', 'failed', 'not_configured']),
        measured: z.int().nullable(),
        threshold: z.int().nullable(),
      }),
    ),
    rejection: z
      .strictObject({
        stage: z.enum(['intake', 'gate', 'review']),
        reasonCodes: z.array(z.string()),
        decidedBy: z.string(),
      })
      .nullable(),
    review: z.strictObject({ decidedBy: z.string(), decidedAt: utc }).nullable(),
    publishedAt: utc.nullable(),
    /** A signed JPEG link or a session-bound path to the private HD review video. */
    preview: z
      .strictObject({
        url: z.union([z.url({ protocol: /^https?$/ }), reviewVideoUrl]),
        width: positiveInt,
        height: positiveInt,
        expiresAt: utc,
      })
      .nullable(),
  })
  .refine(
    ({ preview, video }) =>
      !preview || reviewVideoUrl.safeParse(preview.url).success === Boolean(video),
  );

export type MediaIntakeTerms = z.infer<typeof mediaIntakeTerms>;
export type MediaReviewDecision = z.infer<typeof mediaReviewDecision>;
export type MediaAssetView = z.infer<typeof mediaAssetView>;
export type MediaUploadRequest = z.infer<typeof mediaUploadRequest>;
export type MediaUploadState = z.infer<typeof mediaUploadState>;
export type MediaUploadTicket = z.infer<typeof mediaUploadTicket>;

export interface MediaContract {
  readonly videoUpload: (caller: Caller, command: VideoUploadCommand) => Promise<VideoUploadResult>;
  readonly requestIntakeRule: (
    caller: Caller,
    input: z.infer<typeof mediaIntakeProposal>,
  ) => Promise<z.infer<typeof mediaIntakeApproval>>;
  readonly publishIntakeRule: (
    caller: Caller,
    input: z.infer<typeof mediaIntakePublication>,
  ) => Promise<z.infer<typeof mediaIntakePublished>>;
  readonly openUpload: (caller: Caller, input: MediaUploadRequest) => Promise<MediaUploadTicket>;
  readonly confirmUpload: (caller: Caller, uploadId: string) => Promise<MediaUploadState>;
  /** What waits for a person (DM-15 §08), oldest first. */
  /** Whole queue in the caller's scope, without signing any preview URLs. */
  readonly reviewCounts: (caller: Caller) => Promise<{ waiting: number; own: number }>;
  readonly readReviewVideo: (
    caller: Caller,
    ticket: string,
    range: string | undefined,
  ) => Promise<
    | { size: number; window: null }
    | { size: number; window: { start: number; end: number; partial: boolean }; bytes: Uint8Array }
    | null
  >;
  readonly reviewQueue: (caller: Caller) => Promise<MediaAssetView[]>;
  /** One asset: for a reviewer, or for the person who uploaded it. */
  readonly viewAsset: (caller: Caller, assetRef: string) => Promise<MediaAssetView>;
  readonly decideAsset: (caller: Caller, input: MediaReviewDecision) => Promise<MediaAssetView>;
  readonly withdrawAsset: (
    caller: Caller,
    input: z.infer<typeof mediaWithdrawal>,
  ) => Promise<MediaAssetView>;
  /** For anyone who works with pictures: what an upload is judged by now, or null. */
  readonly currentIntakeRule: (caller: Caller) => Promise<z.infer<typeof mediaIntakeRuleView>>;
  /** The caller's own recent pictures, newest first, so that they can follow each one. */
  readonly myUploads: (caller: Caller) => Promise<MediaAssetView[]>;
}

export const MEDIA_DESK = contract<MediaContract>('media.desk');

/** An approved picture as the buyer site may show it: its public copies, never its master. */
export interface PublicPicture {
  readonly asset: string;
  readonly usage: keyof typeof imageSubjects;
  /** The subject's key as Media holds it (a UUID). */
  readonly subjectId: string;
  readonly variants: readonly {
    readonly profile: string;
    readonly format: string;
    readonly width: number;
    readonly height: number;
  }[];
  readonly publishedAt: Date;
  readonly isSynthetic: boolean;
}

/** What the buyer site asks of Media without an account. */
export interface PublicVideo {
  readonly asset: string;
  readonly usage: 'artisan_at_work' | 'piece_video' | 'work_in_progress';
  readonly subjectId: string;
  readonly depictsPerson: boolean;
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly hasAudio: boolean;
  readonly sizes: Readonly<Record<'720p' | '480p' | 'poster', number>>;
}
interface VideoScope {
  readonly includeSynthetic: boolean;
}
export interface MediaPageContract {
  readonly videos?: {
    readonly list: (
      subjectId: string,
      usage: PublicVideo['usage'],
      view: VideoScope,
    ) => Promise<readonly PublicVideo[]>;
    readonly find: (asset: string, view: VideoScope) => Promise<PublicVideo | null>;
    readonly read: (
      asset: string,
      part: keyof PublicVideo['sizes'],
      start: number,
      end: number,
      view: VideoScope,
    ) => Promise<Uint8Array | null>;
  };
  /** The approved pictures of these subjects for these usages, oldest first. */
  readonly pictures: (
    query: {
      readonly subjectIds: readonly string[];
      readonly usages: readonly (keyof typeof imageSubjects)[];
    },
    view: { readonly includeSynthetic: boolean },
  ) => Promise<readonly PublicPicture[]>;
  /**
   * One public copy of an approved picture, or null: what the CDN serves from `pub/` once there is
   * one (decision 0040). Until hosting, the buyer site's BFF serves it.
   */
  readonly picture: (
    asset: string,
    profile: string,
  ) => Promise<{ readonly contentType: string; readonly bytes: Uint8Array } | null>;
}

export const MEDIA_PAGE = contract<MediaPageContract>('media.page');
