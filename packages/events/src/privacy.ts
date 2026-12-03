import { isUuid } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

// DM-01 §13. A privacy event may carry tokens; it never carries a value or a blind index, because
// the topic's archive is kept for good.
const topic = 'kalakar.platform.privacy.v1';
const aggregateType = 'principal';
const uuid = z.string().refine(isUuid);
const token = z.string().regex(/^tok_[0-9A-HJKMNP-TV-Z]{26}$/);
const requestRef = z.string().regex(/^dsar_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const date = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);

const subject = {
  principal_id: uuid,
  subject_type: z.enum(['buyer', 'artisan', 'staff', 'corporate_contact']),
  /** The person's ID in the service that owns them: DM-05's mirror is keyed by it. */
  subject_ref: uuid,
};

const consent = {
  ...subject,
  purpose_code: z.string().regex(/^[a-z][a-z_.]{2,39}$/),
  notice_version: z.int().min(1),
  channel: z.enum(['web', 'lite_web', 'admin_console', 'field_paper', 'whatsapp', 'api']),
  /** Consumers keep the highest they have seen; a lower one is stale (DM-05 §10). */
  consent_seq: z.int().min(1),
};

export const ConsentRecorded = defineEvent({
  topic,
  eventType: 'ConsentRecorded',
  eventVersion: 1,
  aggregateType,
  payload: consent,
});

export const ConsentWithdrawn = defineEvent({
  topic,
  eventType: 'ConsentWithdrawn',
  eventVersion: 1,
  aggregateType,
  payload: consent,
});

export const ErasureRequested = defineEvent({
  topic,
  eventType: 'ErasureRequested',
  eventVersion: 1,
  aggregateType,
  payload: { ...subject, request_ref: requestRef },
});

export const ErasureCompleted = defineEvent({
  topic,
  eventType: 'ErasureCompleted',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...subject,
    request_ref: requestRef,
    retention_classes: z.array(z.string()),
    /** Each service clears its own blind index and public columns for these. */
    tokens: z.array(token),
    carve_outs: z.array(z.strictObject({ retention_class: z.string(), shred_not_before: date })),
  },
});

export const ExportCompleted = defineEvent({
  topic,
  eventType: 'ExportCompleted',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...subject,
    request_ref: requestRef,
    /** Null when the export was handed over by hand: no file was made (plan §B11). */
    artefact_expires_at: instant.nullable(),
  },
});
