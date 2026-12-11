import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-07 §10: the provenance topic. Its aggregate is the chain, not the piece (§04), so every event of
 * one object is keyed by the chain's `prov_` display ID and arrives in order. Neither event carries a
 * personal value, and ProvenanceRecorded never carries the row hash: a consumer that could recompute
 * one would be a second implementation nobody wrote down.
 */
export const PROVENANCE_TOPIC = 'kalakar.supply.provenance.v1';
const aggregateType = 'provenance_chain';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);

/** DM-07 §03's twelve types. A thirteenth is a payload value, never a new event type (§10). */
export const PROVENANCE_EVENT_TYPES = [
  'PieceRegistered',
  'MakingRecorded',
  'ReadinessReported',
  'BatchDeparted',
  'IntakeCaptured',
  'QualityCheckRecorded',
  'DispatchedToBuyer',
  'DeliveryConfirmed',
  'ReturnInspected',
  'GiClaimRecorded',
  'MakerIdentityWithheld',
  'RecordCorrected',
] as const;
export type ProvenanceEventType = (typeof PROVENANCE_EVENT_TYPES)[number];

/**
 * For SVC-03 and SVC-05: a piece's verification reference exists, minted once and never changed.
 * SVC-03 sets `piece.verification_ref` from it (DM-06 §07).
 */
export const VerificationReferenceMinted = defineEvent({
  topic: PROVENANCE_TOPIC,
  eventType: 'VerificationReferenceMinted',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    chain_ref: ref('prov'),
    /** Twelve characters of Crockford base32, the last a check symbol (DM-07 §04). */
    verification_ref: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{12}$/),
    minted_at: instant,
  },
});

/** For SVC-14: one link was appended to a piece's chain (DM-07 §10). */
export const ProvenanceRecorded = defineEvent({
  topic: PROVENANCE_TOPIC,
  eventType: 'ProvenanceRecorded',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    provenance_event_type: z.enum(PROVENANCE_EVENT_TYPES),
    chain_seq: z.int().min(1),
    occurred_at: instant,
    reason_code: z
      .string()
      .regex(/^[A-Z]+\.[A-Z_]+$/)
      .nullable(),
  },
});
