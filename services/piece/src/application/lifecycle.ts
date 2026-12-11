import { writeAudit } from '@kalakar/audit';
import type { PieceContract, PieceState } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PieceRetired, PieceStateChanged, type EventContext } from '@kalakar/events';
import { fromDisplayId, isDisplayId } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type Caller, type Permission } from '@kalakar/permissions';
import { PieceError } from '../domain/errors.js';
import { codesFor } from './evidence.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';
import { readPiece, toView, type PieceRow } from './view.js';

const CODE = /^[A-Z]+\.[A-Z_]+$/;
/** DM-06 §03: the states a piece may be withdrawn from (`Withdrawn` → retired, PIECE.*). */
const WITHDRAWABLE: readonly PieceState[] = [
  'draft',
  'documented',
  'listed',
  'returned',
  'rejected',
];

/**
 * Moves a piece's commercial state and says so on the piece topic, in one transaction (DM-06 §03).
 * The schema's own matrix refuses any move it does not hold; this only ever asks for one it does.
 */
export async function moveState(
  tx: Tx,
  row: Pick<PieceRow, 'piece_id' | 'display_id'>,
  from: PieceState,
  to: PieceState,
  reasonCode: string | null,
  context: EventContext,
  extra = '',
): Promise<boolean> {
  const { rowCount } = await tx.query(
    `UPDATE app.piece SET state = $3, state_reason_code = $4 ${extra}
     WHERE piece_id = $1 AND state = $2`,
    [row.piece_id, from, to, reasonCode],
  );
  if (rowCount !== 1) return false;
  if (to === 'retired') {
    if (reasonCode === null) throw new PieceError('PIECE.BAD_RETIREMENT');
    await writeOutbox(
      tx,
      FORM,
      PieceRetired.topic,
      PieceRetired.create({
        aggregateId: row.display_id,
        context,
        payload: { piece_ref: row.display_id, from_state: from, reason_code: reasonCode },
      }),
    );
  } else {
    await writeOutbox(
      tx,
      FORM,
      PieceStateChanged.topic,
      PieceStateChanged.create({
        aggregateId: row.display_id,
        context,
        payload: {
          piece_ref: row.display_id,
          from_state: from,
          to_state: to,
          reason_code: reasonCode,
        },
      }),
    );
  }
  return true;
}

/**
 * The transitions Piece makes itself (task 1.39): documentation completed, and withdrawal. Listing
 * and unlisting follow Catalogue's events; reservation and sale follow Availability's (DM-00 §12).
 */
export function lifecycle(
  deps: PieceDeps,
): Pick<PieceContract, 'completeDocumentation' | 'retirePiece'> {
  const { pool } = deps;

  const pieceFor = async (caller: Caller, piece: string, permission: Permission) => {
    if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
    const row = await readPiece(pool, fromDisplayId('piece', piece));
    if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
    const authority = await authorise(deps.access(), {
      caller,
      permission,
      scope: { cluster: row.cluster_id, craft: row.craft_id },
    });
    if (row.is_synthetic !== authority.context.isSynthetic) throw new PieceError('PIECE.UNKNOWN');
    return { row, authority };
  };

  const saved = async (pieceId: string) => {
    const row = await readPiece(pool, pieceId);
    if (row === undefined) throw new PieceError('PIECE.NOT_SAVED');
    return toView(row);
  };

  return {
    async completeDocumentation(caller, piece) {
      const { row, authority } = await pieceFor(caller, piece, 'piece.edit');
      if (row.state === 'documented') return toView(row);
      if (row.state !== 'draft') throw new PieceError('PIECE.WRONG_STATE');
      // What a buyer is shown cannot exist before the reference and the approved photograph do.
      if (row.verification_ref === null) throw new PieceError('PIECE.NO_REFERENCE_YET');
      if (row.primary_asset_approved_id === null) throw new PieceError('PIECE.NO_PRIMARY_PHOTO');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        if (!(await moveState(tx, row, 'draft', 'documented', null, authority.context))) {
          throw new PieceError('PIECE.WRONG_STATE');
        }
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'documented',
          change: { kind: 'update', before: { state: 'draft' }, after: { state: 'documented' } },
        });
      });
      return saved(row.piece_id);
    },

    async retirePiece(caller, { piece, reasonCode }) {
      if (!CODE.test(reasonCode)) throw new PieceError('PIECE.BAD_RETIREMENT');
      const { row, authority } = await pieceFor(caller, piece, 'piece.retire');
      if (!codesFor(authority).retirement.includes(reasonCode)) {
        throw new PieceError('PIECE.EVIDENCE_CODE_UNKNOWN');
      }
      if (row.state === 'retired') return toView(row);
      if (!WITHDRAWABLE.includes(row.state)) throw new PieceError('PIECE.WRONG_STATE');
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        if (!(await moveState(tx, row, row.state, 'retired', reasonCode, authority.context))) {
          throw new PieceError('PIECE.WRONG_STATE');
        }
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'retired',
          change: {
            kind: 'update',
            before: { state: row.state, reason_code: null },
            after: { state: 'retired', reason_code: reasonCode },
          },
        });
      });
      return saved(row.piece_id);
    },
  };
}
