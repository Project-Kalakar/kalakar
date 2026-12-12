import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/**
 * DM-08 §12: the batch's own topic. Its five events here are keyed by the batch's display ID, so
 * everything about one batch arrives in order. `ClusterCalendarChanged` waits for a key that names a
 * cluster (R-0026).
 */
export const BATCH_TOPIC = 'kalakar.supply.batch.v1';
const aggregateType = 'batch';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
const uuid = z.string().refine(isUuidV7);
const day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);
const code = z.string().regex(/^DISC\.[A-Z_]+$/);

/**
 * One object on the manifest. The line's ID goes with it because SVC-12's intake record cites it
 * (DM-09 §04), and the piece because SVC-03 and SVC-04 know nothing of batches but this message.
 */
const line = {
  line_ref: uuid,
  piece_ref: ref('piece'),
  line_kind: z.enum(['sold_piece', 'new_stock', 'return_to_maker']),
};

/** The manifest is frozen: this message's contents cannot change afterwards (DM-08 §12). */
export const BatchSealed = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'BatchSealed',
  eventVersion: 1,
  aggregateType,
  payload: {
    batch_ref: ref('batch'),
    cluster_ref: uuid,
    departure_date: day,
    line_count: z.int().min(1),
    lines: z.array(z.object(line)).min(1),
  },
});

/**
 * The batch left the cluster. Field-observed (DM-00 §07): the phone's own time is the envelope's
 * `client_occurred_at`, and how far out its clock was is here, so SVC-04 carries both unchanged.
 */
export const BatchDispatched = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'BatchDispatched',
  eventVersion: 1,
  aggregateType,
  payload: {
    batch_ref: ref('batch'),
    cluster_ref: uuid,
    transport_mode: z.enum(['bus_parcel', 'shared_tempo', 'dedicated_tempo', 'rail_parcel']),
    dispatched_at: instant,
    clock_offset_ms: z.int(),
    lines: z.array(z.object(line)).min(1),
  },
});

/** The batch reached the hub's door. SVC-12 builds its intake queue from this (DM-09 §12). */
export const BatchArrived = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'BatchArrived',
  eventVersion: 1,
  aggregateType,
  payload: {
    batch_ref: ref('batch'),
    cluster_ref: uuid,
    arrived_at: instant,
    lines: z.array(z.object(line)).min(1),
  },
});

/**
 * Every line was checked and every discrepancy settled. `settled` says how a line's own was: a piece
 * first missing and then found is `resolved`, one given up is `written_off`.
 */
export const BatchReconciled = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'BatchReconciled',
  eventVersion: 1,
  aggregateType,
  payload: {
    batch_ref: ref('batch'),
    cluster_ref: uuid,
    reconciled_at: instant,
    lines: z
      .array(
        z.object({
          ...line,
          outcome: z.enum(['matched', 'missing', 'damaged', 'misidentified']),
          settled: z.enum(['resolved', 'written_off']).nullable(),
        }),
      )
      .min(1),
    unexpected_count: z.int().min(0),
  },
});

/** What was expected and what is in hand disagree. Its owner settles it by the day named. */
export const DiscrepancyRaised = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'DiscrepancyRaised',
  eventVersion: 1,
  aggregateType,
  payload: {
    batch_ref: ref('batch'),
    discrepancy_ref: uuid,
    kind: z.enum(['missing', 'unexpected', 'damaged', 'misidentified']),
    /** Null for an unexpected arrival: no line names it, and what was found may carry no tag. */
    line_ref: uuid.nullable(),
    piece_ref: ref('piece').nullable(),
    reason_code: code,
    owner: ref('user'),
    sla_due_at: instant,
  },
});

/**
 * A parcel's status changed (DM-08 §12, rev. 1.1). Keyed by its owner, a shipment or a corporate
 * order, so it lands beside everything else about the thing it is delivering.
 */
export const ConsignmentStatusChanged = defineEvent({
  topic: BATCH_TOPIC,
  eventType: 'ConsignmentStatusChanged',
  eventVersion: 1,
  aggregateType: 'consignment',
  payload: {
    consignment_ref: uuid,
    courier_code: z.string().regex(/^[A-Z][A-Z0-9_]{1,15}$/),
    awb: z.string().regex(/^[A-Z0-9-]{6,24}$/),
    corporate_delivery_ref: uuid.nullable(),
    from_status: z.enum(['label_generated', 'handed_over', 'in_transit', 'delivered']).nullable(),
    status: z.enum([
      'label_generated',
      'handed_over',
      'in_transit',
      'delivered',
      'returned',
      'lost',
      'cancelled',
    ]),
    reason_code: z
      .string()
      .regex(/^SHIP\.[A-Z_]+$/)
      .nullable(),
    /** When the carrier says it happened, which the delivery + 7 clock runs from. */
    occurred_at: instant,
  },
});
