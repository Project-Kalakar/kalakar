import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-09 §12: what happened to a piece at the hub, every event keyed by the piece's display ID, so one
 * object's life there is one ordered sequence. The stock topic waits for hampers (stage 5).
 */
export const HUB_TOPIC = 'kalakar.supply.hub.v1';
const aggregateType = 'piece';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const uuid = z.string().refine(isUuidV7);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);
const qcCode = z.string().regex(/^QC\.[A-Z_]+$/);
const standard = z.string().regex(/^(qc\.checklist\.[a-z0-9_]+|packing\.spec)@[1-9][0-9]*$/);
const grams = z.int().min(1);
const millimetres = z.int().min(1);

/**
 * A piece was received and scanned. Field-observed (DM-00 §07, DM-09 §03): the tablet works with no
 * signal, so its own time is the envelope's `client_occurred_at` and its clock's error is here.
 * SVC-03 takes it as the piece being at the hub (D-25), which nothing else may say.
 */
export const ItemReceived = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'ItemReceived',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    hub_ref: uuid,
    hub_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
    bin_code: z.string().regex(/^[A-Z]{1,3}-[0-9]{2}-[0-9]{2}$/),
    arrival_kind: z.enum(['cluster_batch', 'direct_drop', 'courier_return', 'corporate_component']),
    condition: z.enum(['sound', 'damaged', 'wrong_item']),
    batch_ref: ref('batch').nullable(),
    line_ref: uuid.nullable(),
    received_at: instant,
    clock_offset_ms: z.int(),
  },
});

const attempt = {
  piece_ref: ref('piece'),
  qc_ref: ref('qc'),
  attempt_no: z.int().min(1),
  craft_ref: ref('craft'),
  checklist_version: standard,
  items_checked: z.int().min(1),
  inspector: ref('user'),
  inspected_at: instant,
  reason_code: qcCode,
};

/** An inspection found nothing wrong, against this version of this craft's checklist. */
export const QCPassed = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'QCPassed',
  eventVersion: 1,
  aggregateType,
  payload: attempt,
});

/** One that did. The findings travel with it: a reader acting on half the fact is the risk (§12). */
export const QCFailed = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'QCFailed',
  eventVersion: 1,
  aggregateType,
  payload: {
    ...attempt,
    verdict: z.enum(['failed_minor', 'failed_major']),
    findings: z
      .array(z.object({ code: qcCode, severity: z.enum(['minor', 'major']), item: z.string() }))
      .min(1),
    photo_ref: ref('asset').nullable(),
  },
});

/** A piece is in its box. SVC-11's parcel is priced from these numbers (DM-08 §08's own units). */
export const ItemPacked = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'ItemPacked',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    hub_ref: uuid,
    order_ref: uuid.nullable(),
    fragility_class: z.enum(['robust', 'moderate', 'fragile', 'very_fragile']),
    spec_version: standard,
    gross_weight_g: grams,
    length_mm: millimetres,
    width_mm: millimetres,
    height_mm: millimetres,
    packed_at: instant,
  },
});

/** A piece left the hub: with a courier, or with somebody who collected it. */
export const ItemDispatched = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'ItemDispatched',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    hub_ref: uuid,
    courier_code: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{1,15}$/)
      .nullable(),
    awb: z
      .string()
      .regex(/^[A-Z0-9-]{6,24}$/)
      .nullable(),
    dispatched_at: instant,
  },
});

/**
 * Damage was noticed as a piece was unwrapped. DM-09 also raises it from a major failure "whose code
 * is a damage code": no code says it is one, so that half waits for the codes (decision 0075).
 */
export const DamageRecorded = defineEvent({
  topic: HUB_TOPIC,
  eventType: 'DamageRecorded',
  eventVersion: 1,
  aggregateType,
  payload: {
    piece_ref: ref('piece'),
    hub_ref: uuid,
    noticed_at: instant,
    batch_ref: ref('batch').nullable(),
    line_ref: uuid.nullable(),
    photo_ref: ref('asset').nullable(),
  },
});
