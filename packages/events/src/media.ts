import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent, type EventSpec, type EventDefinition } from './define.js';
import type { EnvelopeDraft } from './envelope.js';
import { EventError } from './errors.js';

/**
 * DM-15 §11: Media's own topic, keyed by the asset, so every event about one file is ordered. No
 * payload names the person in a picture or its uploader (DM-15 E07). AssetErased waits for task
 * 2.51 (decision 0040): nothing can publish it before then.
 */
export const MEDIA_TOPIC = 'kalakar.platform.media.v1';
const aggregateType = 'asset';

// A missing kind is the original message format. Video never inherits the
// still-photo interpretation, including on a replay from the archive.
const videoProfiles = ['720p', '480p', 'poster'] as const;
const subject = {
  media_kind: z.enum(['image', 'document', 'video']).optional(),
  usage: z.enum([
    'piece_primary',
    'piece_video',
    'artisan_at_work',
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

// These cross-field rules apply on both sides of the wire. The additive JSON
// schema still accepts the original profile vocabulary and shape (DM-00 §16).
function checkMedia({ event_version, payload }: EnvelopeDraft) {
  const video = payload['media_kind'] === 'video';
  const usage = payload['usage'];
  const artisan = usage === 'artisan_at_work';
  const profiles = payload['profiles'];
  if (video) {
    if (
      event_version !== 2 ||
      (!artisan && usage !== 'piece_video' && usage !== 'work_in_progress') ||
      payload['subject_kind'] !== (artisan ? 'artisan' : 'piece') ||
      (Array.isArray(profiles) &&
        (profiles.length !== videoProfiles.length ||
          !videoProfiles.every((profile) => profiles.includes(profile))))
    )
      throw new EventError('EVENT.BAD_PAYLOAD', 'video subject or profiles');
  } else if (
    artisan ||
    usage === 'piece_video' ||
    (Array.isArray(profiles) && videoProfiles.some((profile) => profiles.includes(profile)))
  ) {
    throw new EventError('EVENT.BAD_PAYLOAD', 'missing video kind');
  }
}

function mediaEvent<S extends z.ZodRawShape>(spec: EventSpec<S>): EventDefinition<S> {
  const definition = defineEvent(spec);
  return {
    ...definition,
    create(input) {
      const draft = definition.create(input);
      checkMedia(draft);
      return draft;
    },
    read(envelope) {
      const value = definition.read(envelope);
      checkMedia(envelope);
      return value;
    },
  };
}

/** For SVC-03, and by usage SVC-19, SVC-04 and SVC-02: a picture passed review and is public. */
export const AssetApproved = mediaEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetApproved',
  eventVersion: 2,
  aggregateType,
  payload: {
    ...subject,
    cdn_prefix: z.string().regex(/^pub\/[0-9a-f-]{36}\/$/),
    /** Image profiles in AVIF, WebP and JPEG, or exactly two renditions and a poster. */
    profiles: z
      .array(z.enum(['tiny', 'thumb', 'card', 'detail', 'zoom', 'wide', ...videoProfiles]))
      .min(1),
  },
});

/** For the artisan's and ops' BFFs: the stage, and the specific reasons, never just "failed". */
export const AssetRejected = mediaEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetRejected',
  eventVersion: 2,
  aggregateType,
  payload: {
    ...subject,
    stage: z.enum(['intake', 'gate', 'review']),
    reason_codes: z.array(reasonCode).min(1),
  },
});

/** For SVC-03, SVC-04, SVC-19 and SVC-06: a published picture is no longer shown. */
export const AssetWithdrawn = mediaEvent({
  topic: MEDIA_TOPIC,
  eventType: 'AssetWithdrawn',
  eventVersion: 2,
  aggregateType,
  payload: {
    ...subject,
    reason_code: z.enum(['MEDIA.REPLACED', 'MEDIA.TAKEDOWN', 'MEDIA.CONSENT_WITHDRAWN']),
  },
});
