import { isUuidV7 } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

/** DM-06 §13: the piece's own topic, every event keyed by the piece's display ID. */
export const PIECE_TOPIC = 'kalakar.supply.piece.v1';

const ref = (prefix: string) =>
  z.string().regex(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));

/**
 * A piece is created, in draft (DM-06 §05, §13). SVC-04 starts its provenance chain from it; it names
 * the object, its maker, craft and cluster, and how it is held, and nothing about a person.
 */
export const PieceCreated = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceCreated',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    artisan_ref: ref('artisan'),
    craft_ref: ref('craft'),
    cluster_ref: z.string().refine(isUuidV7),
    stock_posture: z.enum(['hub_held', 'village_held', 'made_to_order']),
    location: z.enum(['with_artisan', 'at_hub']),
    hold_rule: z.enum(['corporate_stock', 'high_value', 'fragile', 'proven_seller']).nullable(),
    hold_rule_version: z
      .string()
      .regex(/^hold\.rules@[1-9][0-9]*$/)
      .nullable(),
  },
});

const states = z.enum([
  'draft',
  'documented',
  'listed',
  'reserved',
  'sold',
  'in_fulfilment',
  'dispatched',
  'delivered',
  'returned',
  'rejected',
  'retired',
  'written_off',
]);
const locations = z.enum([
  'with_artisan',
  'in_transit_inbound',
  'at_hub',
  'with_courier',
  'with_customer',
  'in_transit_return',
  'unknown',
]);
const reasonCode = z
  .string()
  .regex(/^[A-Z]+\.[A-Z_]+$/)
  .nullable();

/** DM-06 §03: every state transition but listing and retirement, from, to, and why when it must say. */
export const PieceStateChanged = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceStateChanged',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    from_state: states,
    to_state: states,
    reason_code: reasonCode,
  },
});

/** DM-06 §03: documented → listed, and returned → listed. For SVC-08 and SVC-16. */
export const PieceListed = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceListed',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    from_state: z.enum(['documented', 'returned']),
    craft_ref: ref('craft'),
  },
});

/** DM-06 §03: entry to retired, with its PIECE. reason; unlisting is the demand side's concern. */
export const PieceRetired = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceRetired',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    from_state: states,
    reason_code: z.string().regex(/^[A-Z]+\.[A-Z_]+$/),
  },
});

/** DM-06 §04: every move on the location axis. Never a commercial outcome. */
export const PieceLocationChanged = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceLocationChanged',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    from_location: locations,
    to_location: locations,
  },
});

/**
 * DM-06 §08 (rev. 1.1): a maker reported a piece in the village ready, or not. Field-observed: a
 * report from a phone carries the phone's own time in the envelope's `client_occurred_at`, and here
 * how far out its clock was when it was sent, so SVC-04 can carry both onto the chain unchanged.
 */
export const PieceReadyReported = defineEvent({
  topic: PIECE_TOPIC,
  eventType: 'PieceReadyReported',
  eventVersion: 1,
  aggregateType: 'piece',
  payload: {
    piece_ref: ref('piece'),
    artisan_ref: ref('artisan'),
    cluster_ref: z.string().refine(isUuidV7),
    report_seq: z.int().min(1),
    ready: z.boolean(),
    reason_code: reasonCode,
    clock_offset_ms: z.int().nullable(),
  },
});
