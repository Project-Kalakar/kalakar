import type { LineKind, PieceState, TravelPiece, TravelRefusal } from '@kalakar/contracts';

/** Unsold, and still on the way to being offered or offered already (DM-06 §03). */
const UNSOLD: readonly PieceState[] = ['draft', 'documented', 'listed'];
/** Promised to somebody: it travels as a sold piece, against its order. */
const PROMISED: readonly PieceState[] = ['reserved', 'sold', 'in_fulfilment'];

export type Travel =
  | { readonly kind: LineKind; readonly refusal: null }
  | { readonly kind: null; readonly refusal: TravelRefusal };

const no = (refusal: TravelRefusal): Travel => ({ kind: null, refusal });

/**
 * Whether a piece may go on a cluster's batch, and as what (DM-08 §05 and §12). Stock the hub keeps
 * goes on the next batch; stock kept in the village travels only once it is sold, which needs an
 * order (stage 3), and so does a piece made to order. A retired piece never travels, nor a rejected
 * one: DM-06 would have it come back reworked, and DM-09 would refuse to look at it (R-0031).
 */
export function travelOf(
  piece: TravelPiece | undefined,
  batch: { readonly clusterId: string; readonly synthetic: boolean },
  hasPaidOrder = false,
): Travel {
  if (piece?.isSynthetic !== batch.synthetic) return no('LOGISTICS.UNKNOWN_PIECE');
  if (piece.clusterId !== batch.clusterId) return no('LOGISTICS.OTHER_CLUSTER');
  if (piece.location !== 'with_artisan') return no('LOGISTICS.NOT_IN_VILLAGE');
  if (
    hasPaidOrder &&
    piece.stockPosture === 'village_held' &&
    (piece.state === 'sold' || piece.state === 'in_fulfilment')
  )
    return { kind: 'sold_piece', refusal: null };
  if (PROMISED.includes(piece.state)) return no('LOGISTICS.SOLD_NEEDS_ORDER');
  if (!UNSOLD.includes(piece.state)) return no('LOGISTICS.NOT_FOR_TRAVEL');
  if (piece.stockPosture === 'made_to_order') return no('LOGISTICS.SOLD_NEEDS_ORDER');
  if (piece.stockPosture === 'village_held') return no('LOGISTICS.STAYS_IN_VILLAGE');
  return { kind: 'new_stock', refusal: null };
}
