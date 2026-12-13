import { writeAudit } from '@kalakar/audit';
import {
  SYNTHETIC_TAG_REASONS,
  TAG_ENDING_REASONS,
  TAG_ENDINGS,
  TAG_RETIREMENT_REASONS,
  type PieceContract,
} from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { fromDisplayId, isDisplayId, isUuidV7 } from '@kalakar/ids';
import { authorise, type Authority, type Caller } from '@kalakar/permissions';
import { PieceError } from '../domain/errors.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';
import { readPiece, toView, type PieceRow } from './view.js';

const CODE = /^[A-Z]+\.[A-Z_]+$/;

function reasonsFor(authority: Authority): readonly string[] {
  return authority.context.isSynthetic
    ? [...TAG_RETIREMENT_REASONS, ...SYNTHETIC_TAG_REASONS]
    : TAG_RETIREMENT_REASONS;
}

/**
 * A piece's tag (task 1.37, DM-06 §07): a sticker whose QR code points at the piece's verification
 * reference, which Provenance minted and which never changes. The tag has no identifier of its own;
 * a reprint retires the live one for a reason and records a new one carrying the same reference.
 */
export function tags(deps: PieceDeps): Pick<PieceContract, 'printTag' | 'reprintTag' | 'tagCodes'> {
  const { pool } = deps;

  /** The piece a person may tag: under `piece.edit` in its maker's cluster and craft. */
  const pieceFor = async (caller: Caller, piece: string) => {
    if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
    const row = await readPiece(pool, fromDisplayId('piece', piece));
    if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
    const authority = await authorise(deps.access(), {
      caller,
      permission: 'piece.edit',
      scope: { cluster: row.cluster_id, craft: row.craft_id },
    });
    if (row.is_synthetic !== authority.context.isSynthetic) throw new PieceError('PIECE.UNKNOWN');
    return { row, authority };
  };

  /** Locks the piece, then says whether this tag is already its live one (a retry). */
  const lockFor = async (tx: Tx, row: PieceRow, tagId: string): Promise<'done' | 'free'> => {
    await tx.query('SELECT 1 FROM app.piece WHERE piece_id = $1 FOR UPDATE', [row.piece_id]);
    const { rows } = await tx.query<{ piece_id: string; status: string }>(
      'SELECT piece_id, status FROM app.piece_tag WHERE piece_tag_id = $1',
      [tagId],
    );
    const [earlier] = rows;
    if (earlier === undefined) return 'free';
    if (earlier.piece_id !== row.piece_id) throw new PieceError('PIECE.CONFLICT');
    return 'done';
  };

  const insertTag = async (tx: Tx, row: PieceRow, tagId: string, by: string) => {
    await tx.query(
      `INSERT INTO app.piece_tag (piece_tag_id, piece_id, tag_seq, printed_by)
       SELECT $1, $2, COALESCE(max(tag_seq), 0) + 1, $3 FROM app.piece_tag WHERE piece_id = $2`,
      [tagId, row.piece_id, by],
    );
  };

  const saved = async (pieceId: string) => {
    const row = await readPiece(pool, pieceId);
    if (row === undefined) throw new PieceError('PIECE.NOT_SAVED');
    return toView(row);
  };

  return {
    async printTag(caller, { piece, tagId }) {
      if (!isUuidV7(tagId)) throw new PieceError('PIECE.BAD_TAG');
      const { row, authority } = await pieceFor(caller, piece);
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        if ((await lockFor(tx, row, tagId)) === 'done') return;
        const current = await readPiece(tx, row.piece_id);
        // The tag encodes the reference, so there is nothing to print before Provenance mints it.
        if (current?.verification_ref === null) throw new PieceError('PIECE.NO_REFERENCE_YET');
        if (current?.tag_id !== null) throw new PieceError('PIECE.TAG_LIVE');
        await insertTag(tx, row, tagId, caller.actor);
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'tag_printed',
          change: { kind: 'command' },
        });
      });
      return saved(row.piece_id);
    },

    async reprintTag(caller, { piece, tagId, ending, reasonCode }) {
      if (!isUuidV7(tagId) || !TAG_ENDINGS.includes(ending) || !CODE.test(reasonCode)) {
        throw new PieceError('PIECE.BAD_TAG');
      }
      const { row, authority } = await pieceFor(caller, piece);
      if (!reasonsFor(authority).includes(reasonCode)) {
        throw new PieceError('PIECE.TAG_CODE_UNKNOWN');
      }
      // "Destroyed" is no reason for a tag that was replaced: the two would disagree for good.
      const endings: readonly string[] = Object.values(TAG_ENDING_REASONS);
      if (endings.includes(reasonCode) && reasonCode !== TAG_ENDING_REASONS[ending]) {
        throw new PieceError('PIECE.TAG_CODE_OTHER_ENDING');
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        if ((await lockFor(tx, row, tagId)) === 'done') return;
        const { rowCount } = await tx.query(
          `UPDATE app.piece_tag SET status = $2, retired_at = clock_timestamp(),
                  retired_reason_code = $3
            WHERE piece_id = $1 AND status = 'active'`,
          [row.piece_id, ending, reasonCode],
        );
        if (rowCount !== 1) throw new PieceError('PIECE.NO_TAG');
        await insertTag(tx, row, tagId, caller.actor);
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'tag_reprinted',
          change: { kind: 'command' },
        });
      });
      return saved(row.piece_id);
    },

    async tagCodes(caller) {
      const authority = await authorise(deps.access(), { caller, permission: 'piece.view' });
      return { reasons: reasonsFor(authority), synthetic: authority.context.isSynthetic };
    },
  };
}
