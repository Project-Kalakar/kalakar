import type { PieceTravelContract, TravelPiece } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { columns, fromPiece, type PieceRow } from './view.js';

const MOST = 1000;

const travelling = (row: PieceRow): TravelPiece => ({
  piece: row.display_id,
  artisan: toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
  craft: toDisplayId('craft', row.craft_id as Id<'craft'>),
  clusterId: row.cluster_id,
  state: row.state,
  location: row.location,
  stockPosture: row.stock_posture,
  weightG: row.weight_g,
  verificationRef: row.verification_ref,
  isSynthetic: row.is_synthetic,
});

/**
 * What SVC-11 asks before a piece goes on a batch (DM-08 §05, §12): where it is, whose it is, and how
 * it is held. Whether it may travel is SVC-11's to say; what is true of the piece is SVC-03's.
 */
export function pieceTravel(pool: Pool): PieceTravelContract {
  return {
    async pieces(refs) {
      const ids = [...new Set(refs)]
        .filter((ref) => isDisplayId('piece', ref))
        .map((ref) => fromDisplayId('piece', ref));
      if (ids.length === 0) return [];
      const { rows } = await pool.query<PieceRow>(
        `SELECT ${columns} ${fromPiece} WHERE p.piece_id = ANY($1::uuid[])`,
        [ids],
      );
      return rows.map(travelling);
    },

    async inVillage(clusterId, { synthetic }) {
      const { rows } = await pool.query<PieceRow>(
        `SELECT ${columns} ${fromPiece}
          WHERE p.cluster_id = $1 AND p.location = 'with_artisan' AND p.is_synthetic = $2
          ORDER BY p.created_at, p.piece_id LIMIT ${String(MOST)}`,
        [clusterId, synthetic],
      );
      return rows.map(travelling);
    },
  };
}
