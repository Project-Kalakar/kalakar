import type { PiecePageContract, PublicAvailability, PublicPiece } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { columns, fromPiece, type PieceRow } from './view.js';

const MOST = 500;

/** DM-06 §03's states as a buyer is told them; a state not named here is not shown at all. */
const AVAILABILITY: Partial<Record<PieceRow['state'], PublicAvailability>> = {
  listed: 'available',
  reserved: 'reserved',
  sold: 'sold',
  in_fulfilment: 'sold',
  dispatched: 'sold',
  delivered: 'sold',
};

/**
 * What the buyer site reads of a piece (tasks 1.52, 1.55): a listed piece, or one sold, whose page
 * stays up (brief, fact 4). Never its cluster, its maker's payout, its hold rule or its notes.
 */
export function piecePage(pool: Pool): PiecePageContract {
  return {
    async pieces(refs, view) {
      const ids = [...new Set(refs)]
        .filter((ref) => isDisplayId('piece', ref))
        .slice(0, MOST)
        .map((ref) => fromDisplayId('piece', ref));
      if (ids.length === 0) return [];
      const { rows } = await pool.query<PieceRow>(
        `SELECT ${columns} ${fromPiece}
          WHERE p.piece_id = ANY($1::uuid[]) AND p.state = ANY($2::text[])
            AND ($3 OR NOT p.is_synthetic)`,
        [ids, Object.keys(AVAILABILITY), view.includeSynthetic],
      );
      return rows.flatMap((row): PublicPiece[] => {
        const availability = AVAILABILITY[row.state];
        if (availability === undefined) return [];
        return [
          {
            piece: toDisplayId('piece', row.piece_id as Id<'piece'>),
            availability,
            soldAt: availability === 'sold' ? row.state_changed_at : null,
            heldAt: row.location === 'with_artisan' ? 'maker' : 'hub',
            shopPriceMinor: row.shop_price_minor?.toString() ?? null,
            verificationRef: row.verification_ref,
            primaryAsset:
              row.primary_asset_approved_id === null
                ? null
                : toDisplayId('asset', row.primary_asset_approved_id as Id<'asset'>),
            dimensionsMm:
              row.length_mm === null || row.width_mm === null || row.height_mm === null
                ? null
                : { length: row.length_mm, width: row.width_mm, height: row.height_mm },
            weightG: row.weight_g,
            isSynthetic: row.is_synthetic,
          },
        ];
      });
    },
  };
}
