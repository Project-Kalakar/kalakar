import { writeAudit } from '@kalakar/audit';
import { PRICING_BANDS_V1, type PieceContract, type PieceState } from '@kalakar/contracts';
import { transaction, type Tx } from '@kalakar/db';
import { PieceListed, PieceRetired, PieceStateChanged, type EventContext } from '@kalakar/events';
import { fromDisplayId, isDisplayId, toDisplayId, type Id } from '@kalakar/ids';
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
/** A price is set before the piece is offered; a listed piece is unlisted to be repriced. */
const PRICEABLE: readonly PieceState[] = ['draft', 'documented', 'returned'];

/**
 * Moves a piece's commercial state and says so on the piece topic, in one transaction (DM-06 §03).
 * The schema's own matrix refuses any move it does not hold; this only ever asks for one it does.
 */
export async function moveState(
  tx: Tx,
  row: Pick<PieceRow, 'piece_id' | 'display_id'> & { readonly craft_id?: string },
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
  // DM-06 §03: documented → listed and returned → listed are PieceListed; a reservation or a sale
  // undone (reserved → listed, sold → listed) is PieceStateChanged, as the matrix's event column says.
  if (to === 'listed' && from !== 'reserved' && from !== 'sold') {
    if ((from !== 'documented' && from !== 'returned') || row.craft_id === undefined) {
      throw new PieceError('PIECE.WRONG_STATE');
    }
    await writeOutbox(
      tx,
      FORM,
      PieceListed.topic,
      PieceListed.create({
        aggregateId: row.display_id,
        context,
        payload: {
          piece_ref: row.display_id,
          from_state: from,
          craft_ref: toDisplayId('craft', row.craft_id as Id<'craft'>),
        },
      }),
    );
  } else if (to === 'retired') {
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
): Pick<PieceContract, 'completeDocumentation' | 'retirePiece' | 'setPrice'> {
  const { pool } = deps;

  const pieceFor = async (
    caller: Caller,
    piece: string,
    permission: Permission,
    stepUp = false,
  ) => {
    if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
    const row = await readPiece(pool, fromDisplayId('piece', piece));
    if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
    const authority = await authorise(deps.access(), {
      caller,
      permission,
      scope: { cluster: row.cluster_id, craft: row.craft_id },
      ...(stepUp ? { stepUp: true } : {}),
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
    async setPrice(caller, { piece, priceMinor }) {
      if (!/^[1-9][0-9]{0,11}00$/.test(priceMinor)) throw new PieceError('PIECE.BAD_PRICE');
      // No band covers any craft under pricing.bands@1, so every price is outside the rules.
      const { row, authority } = await pieceFor(caller, piece, 'piece.price.set', true);
      if (!PRICEABLE.includes(row.state)) throw new PieceError('PIECE.WRONG_STATE');
      if (
        row.shop_price_minor?.toString() === priceMinor &&
        row.pricing_rule_version_ref === PRICING_BANDS_V1.ruleVersionId
      ) {
        return toView(row);
      }
      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        // DM-06's piece_price_covers_payout refuses a price below the agreed payout.
        const { rows } = await tx.query<{ payout: string | null }>(
          `SELECT agreed_payout_minor AS payout FROM app.piece WHERE piece_id = $1 FOR UPDATE`,
          [row.piece_id],
        );
        const payout = rows[0]?.payout ?? null;
        if (payout !== null && BigInt(priceMinor) < BigInt(payout)) {
          throw new PieceError('PIECE.PRICE_BELOW_PAYOUT');
        }
        await tx.query(
          `UPDATE app.piece SET shop_price_minor = $2, pricing_rule_version_ref = $3
            WHERE piece_id = $1`,
          [row.piece_id, priceMinor, PRICING_BANDS_V1.ruleVersionId],
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: row.display_id,
          action: 'price_set',
          change: {
            kind: 'update',
            before: {
              shop_price_minor: row.shop_price_minor?.toString() ?? null,
              pricing_version: row.pricing_rule_version_ref === null ? null : 'earlier',
            },
            after: { shop_price_minor: priceMinor, pricing_version: PRICING_BANDS_V1.label },
          },
        });
      });
      return saved(row.piece_id);
    },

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
