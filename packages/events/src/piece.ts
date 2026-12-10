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
