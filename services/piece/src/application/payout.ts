import { writeAudit } from '@kalakar/audit';
import type { PieceContract, PieceState, PieceTermsContract } from '@kalakar/contracts';
import { constraintOf, transaction, type Pool } from '@kalakar/db';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
import { authorise } from '@kalakar/permissions';
import { PieceError } from '../domain/errors.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';
import { readPiece, toView } from './view.js';

/** Agreed before it is sold: a payout settled after the sale would be a price paid in hindsight. */
const AGREEABLE: readonly PieceState[] = ['draft', 'documented', 'listed', 'returned'];

/** An instant's India calendar day (DM-00 §07). */
const indiaDay = (at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);

/**
 * A piece's agreed payout (DM-06 §07): the maker's rate for its craft that day, with the rate's
 * version, so that a rate lowered later never appears to have applied to a piece agreed before.
 */
export function payouts(deps: PieceDeps): Pick<PieceContract, 'agreePayout'> {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());
  return {
    async agreePayout(caller, piece) {
      if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
      const row = await readPiece(pool, fromDisplayId('piece', piece));
      if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'piece.edit',
        scope: { cluster: row.cluster_id, craft: row.craft_id },
      });
      if (row.is_synthetic !== authority.context.isSynthetic) throw new PieceError('PIECE.UNKNOWN');
      if (row.agreed_payout_minor !== null) return toView(row);
      if (!AGREEABLE.includes(row.state)) throw new PieceError('PIECE.WRONG_STATE');
      if (deps.rates === undefined) throw new PieceError('PIECE.NO_RATE');
      // Asked before the transaction: a call to another service never holds a lock (§B1.9).
      const rate = await deps
        .rates()
        .rateOn(
          toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
          toDisplayId('craft', row.craft_id as Id<'craft'>),
          indiaDay(now()),
        );
      if (rate === null) throw new PieceError('PIECE.NO_RATE');
      const agreeing = transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rowCount } = await tx.query(
          `UPDATE app.piece SET agreed_payout_minor = $2, payout_rate_version_ref = $3
            WHERE piece_id = $1 AND agreed_payout_minor IS NULL AND state = ANY($4::text[])`,
          [row.piece_id, rate.rateMinor.toString(), rate.rateVersion, AGREEABLE],
        );
        // Agreed, or sold, by someone else meanwhile: what is saved is read back below.
        if (rowCount === 0) return;
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'payout_agreed',
          change: {
            kind: 'update',
            before: { agreed_payout_minor: null, rate_version_id: null },
            after: {
              agreed_payout_minor: rate.rateMinor.toString(),
              rate_version_id: rate.rateVersion,
            },
          },
        });
      });
      try {
        await agreeing;
      } catch (error) {
        // A shop price already set below the rate: the row refuses it (DM-06 §07).
        if (constraintOf(error) === 'piece_price_covers_payout') {
          throw new PieceError('PIECE.PRICE_BELOW_PAYOUT');
        }
        throw error;
      }
      const saved = await readPiece(pool, row.piece_id);
      if (saved?.agreed_payout_minor === null || saved === undefined) {
        throw new PieceError('PIECE.WRONG_STATE');
      }
      return toView(saved);
    },
  };
}

/** What SVC-13 asks: the agreed payout of each piece that has one. */
export function pieceTerms(pool: Pool): PieceTermsContract {
  return {
    async terms(refs) {
      const ids = [...new Set(refs)]
        .filter((ref) => isDisplayId('piece', ref))
        .map((ref) => fromDisplayId('piece', ref));
      if (ids.length === 0) return [];
      const { rows } = await pool.query<{
        display_id: string;
        artisan_id: string;
        agreed_payout_minor: bigint;
        payout_rate_version_ref: string;
      }>(
        `SELECT display_id, artisan_id, agreed_payout_minor, payout_rate_version_ref
           FROM app.piece WHERE piece_id = ANY($1::uuid[]) AND agreed_payout_minor IS NOT NULL`,
        [ids],
      );
      return rows.map((row) => ({
        piece: row.display_id,
        artisan: toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
        payoutMinor: row.agreed_payout_minor,
        rateVersion: row.payout_rate_version_ref,
      }));
    },
  };
}
