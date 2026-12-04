import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-15 §11: Media's own topic, keyed by the asset, so every event about one file is ordered. No
 * payload names the person in a picture or its uploader (DM-15 E07). AssetErased waits for task
 * 2.51 (decision 0040): nothing can publish it before then.
 */
export const MEDIA_TOPIC = 'kalakar.platform.media.v1';
const aggregateType = 'asset';

const subject = {
  usage: z.enum([
    'piece_primary',
    'work_in_progress',
    'banner',
    'artisan_portrait',
    'condition_note',
    'qc_finding',
    'delivery_receipt',
    'impact_report',
    'corporate_logo',
    'applicant_work',
    'support_attachment',
  ]),
  subject_kind: z.enum([
    'piece',
    'banner',
    'artisan',
    'corporate_order',
    'hamper_definition',
    'applicant',
    'ticket',
  ]),
  subject_id: z.string().refine(isUuidV7),
};
const reasonCode = z.string().regex(/^MEDIA\.[A-Z_]+$/);

/** For SVC-03, and by usage SVC-19, SVC-04 and SVC-02: a picture passed review and is public. */
export const AssetApproved = defineEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetApproved',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...subject,
    cdn_prefix: z.string().regex(/^pub\/[0-9a-f-]{36}\/$/),
    /** Each published in AVIF, WebP and JPEG. */
    profiles: z.array(z.enum(['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide'])).min(1),
  },
});

/** For the artisan's and ops' BFFs: the stage, and the specific reasons, never just "failed". */
export const AssetRejected = defineEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetRejected',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...subject,
    stage: z.enum(['intake', 'gate', 'review']),
    reason_codes: z.array(reasonCode).min(1),
  },
});

/** For SVC-03, SVC-04, SVC-19 and SVC-06: a published picture is no longer shown. */
export const AssetWithdrawn = defineEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetWithdrawn',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...subject,
    reason_code: z.enum(['MEDIA.REPLACED', 'MEDIA.TAKEDOWN', 'MEDIA.CONSENT_WITHDRAWN']),
  },
});
