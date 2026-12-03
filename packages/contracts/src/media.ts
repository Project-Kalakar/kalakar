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

export const mediaIntakeApproval = z.strictObject({ requestId: uuidV7, expiresAt: utc });
export const mediaIntakePublished = z.strictObject({ version: positiveInt, effectiveFrom: utc });
export const mediaIntakeProposal = z.strictObject({
  terms: mediaIntakeTerms,
  justification: z.string().trim().min(10).max(500),
});
export const mediaIntakePublication = z.strictObject({
  terms: mediaIntakeTerms,
  approvalId: uuidV7,
});

export type MediaIntakeTerms = z.infer<typeof mediaIntakeTerms>;
export type MediaUploadRequest = z.infer<typeof mediaUploadRequest>;
export type MediaUploadState = z.infer<typeof mediaUploadState>;
export type MediaUploadTicket = z.infer<typeof mediaUploadTicket>;

export interface MediaContract {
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
}

export const MEDIA_DESK = contract<MediaContract>('media.desk');
