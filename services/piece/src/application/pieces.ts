import { writeAudit } from '@kalakar/audit';
import {
  HOLD_RULES,
  type HoldRule,
  type NewPiece,
  type PieceContract,
  type PieceView,
} from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { PieceCreated } from '@kalakar/events';
import { fromDisplayId, isDisplayId, isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise } from '@kalakar/permissions';
import { ruleInForceOrNone } from '@kalakar/rules';
import { PieceError } from '../domain/errors.js';
import { HOLD_RULES_SET, firstByPrecedence } from '../domain/hold-rules.js';
import { FORM, SERVICE, type PieceDeps } from './deps.js';

interface PieceRow {
  piece_id: string;
  display_id: string;
  artisan_id: string;
  craft_id: string;
  cluster_id: string;
  state: PieceView['state'];
  state_changed_at: Date;
  location: PieceView['location'];
  location_changed_at: Date;
  stock_posture: PieceView['stockPosture'];
  hold_rule: HoldRule | null;
  hold_version: number | null;
  length_mm: number | null;
  width_mm: number | null;
  height_mm: number | null;
  weight_g: number | null;
  verification_ref: string | null;
  is_synthetic: boolean;
  created_at: Date;
}

const columns = `p.piece_id, p.display_id, p.artisan_id, p.craft_id, p.cluster_id, p.state,
  p.state_changed_at, p.location, p.location_changed_at, p.stock_posture, p.hold_rule,
  r.version_no AS hold_version, p.length_mm, p.width_mm, p.height_mm, p.weight_g,
  p.verification_ref, p.is_synthetic, p.created_at`;
const fromPiece = `FROM app.piece p LEFT JOIN app.rule_version r
  ON r.rule_version_id = p.hold_rule_version_ref`;

function toView(row: PieceRow): PieceView {
  return {
    piece: row.display_id,
    artisan: toDisplayId('artisan', row.artisan_id as Id<'artisan'>),
    craft: toDisplayId('craft', row.craft_id as Id<'craft'>),
    clusterId: row.cluster_id,
    state: row.state,
    stateChangedAt: row.state_changed_at,
    location: row.location,
    locationChangedAt: row.location_changed_at,
    stockPosture: row.stock_posture,
    holdRule: row.hold_rule,
    holdRulesVersion: row.hold_version,
    dimensionsMm:
      row.length_mm === null || row.width_mm === null || row.height_mm === null
        ? null
        : { length: row.length_mm, width: row.width_mm, height: row.height_mm },
    weightG: row.weight_g,
    verificationRef: row.verification_ref,
    createdAt: row.created_at,
  };
}

/**
 * A piece (task 1.36, DM-06 §§02–05, §09): created in draft, with its maker, its commercial state and
 * its location kept as two axes that nothing here couples. Hub-held when a person ticked a hold rule
 * under the `hold.rules` version in force, which the piece pins; otherwise kept in the village.
 */
export function pieces(
  deps: PieceDeps,
): Pick<PieceContract, 'createPiece' | 'listPieces' | 'viewPiece'> {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  const read = async (pieceId: string): Promise<PieceRow | undefined> => {
    const { rows } = await pool.query<PieceRow>(
      `SELECT ${columns} ${fromPiece} WHERE p.piece_id = $1`,
      [pieceId],
    );
    return rows[0];
  };

  return {
    async createPiece(caller, input) {
      check(input);
      const artisans = deps.artisans();
      // The maker as Artisan holds them: their cluster, that they are active and practise the craft.
      const maker = await artisans.viewArtisan(caller, input.artisan);
      if (maker.status !== 'active') throw new PieceError('PIECE.ARTISAN_NOT_ACTIVE');
      const crafts = await artisans.listCrafts(caller, input.artisan);
      if (!crafts.some(({ craft, retiredAt }) => craft === input.craft && retiredAt === null)) {
        throw new PieceError('PIECE.CRAFT_NOT_PRACTISED');
      }
      const craftId = fromDisplayId('craft', input.craft);
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'piece.create',
        scope: { cluster: maker.clusterId, craft: craftId },
      });
      const at = now();
      let holdRule: HoldRule | null = null;
      let holdVersion: { readonly id: string; readonly versionNo: number } | null = null;
      if (input.stockPosture === 'hub_held') {
        const rules = await ruleInForceOrNone(pool, HOLD_RULES_SET, at);
        if (rules === undefined) throw new PieceError('PIECE.HOLD_RULES_NOT_IN_FORCE');
        holdRule = firstByPrecedence(precedenceOf(rules.body), input.holdRules);
        if (holdRule === null) throw new PieceError('PIECE.HOLD_RULE_REQUIRED');
        holdVersion = { id: rules.ruleVersionId, versionNo: rules.versionNo };
      }
      const artisanId = fromDisplayId('artisan', input.artisan);
      const display = toDisplayId('piece', input.pieceId as Id<'piece'>);
      const synthetic = authority.context.isSynthetic;

      const same = (row: PieceRow) =>
        row.artisan_id === artisanId &&
        row.craft_id === craftId &&
        row.stock_posture === input.stockPosture &&
        row.hold_rule === holdRule &&
        row.length_mm === (input.dimensionsMm?.length ?? null) &&
        row.width_mm === (input.dimensionsMm?.width ?? null) &&
        row.height_mm === (input.dimensionsMm?.height ?? null) &&
        row.weight_g === input.weightG &&
        row.is_synthetic === synthetic;
      const earlier = await read(input.pieceId);
      if (earlier !== undefined) {
        if (!same(earlier)) throw new PieceError('PIECE.CONFLICT');
        return toView(earlier);
      }

      await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const { rowCount } = await tx.query(
          `INSERT INTO app.piece
             (piece_id, display_id, artisan_id, craft_id, cluster_id, stock_posture, hold_rule,
              hold_rule_version_ref, length_mm, width_mm, height_mm, weight_g, is_synthetic)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           ON CONFLICT (piece_id) DO NOTHING`,
          [
            input.pieceId,
            display,
            artisanId,
            craftId,
            maker.clusterId,
            input.stockPosture,
            holdRule,
            holdVersion?.id ?? null,
            input.dimensionsMm?.length ?? null,
            input.dimensionsMm?.width ?? null,
            input.dimensionsMm?.height ?? null,
            input.weightG,
            synthetic,
          ],
        );
        // Another request with this ID got there first: the check below says whether it was this one.
        if (rowCount !== 1) return;
        await writeOutbox(
          tx,
          FORM,
          PieceCreated.topic,
          PieceCreated.create({
            aggregateId: display,
            context: authority.context,
            occurredAt: at,
            payload: {
              piece_ref: display,
              artisan_ref: input.artisan,
              craft_ref: input.craft,
              cluster_ref: maker.clusterId,
              stock_posture: input.stockPosture,
              location: 'with_artisan',
              hold_rule: holdRule,
              hold_rule_version:
                holdVersion === null ? null : `${HOLD_RULES_SET}@${String(holdVersion.versionNo)}`,
            },
          }),
        );
        await writeAudit(tx, FORM, {
          ...authority,
          serviceId: SERVICE,
          entityType: 'piece',
          entityId: display,
          action: 'created',
          change: {
            kind: 'create',
            after: {
              state: 'draft',
              location: 'with_artisan',
              stock_posture: input.stockPosture,
              hold_rule: holdRule,
              artisan_id: input.artisan,
            },
          },
        });
      });
      const saved = await read(input.pieceId);
      if (saved === undefined) throw new PieceError('PIECE.NOT_SAVED');
      if (!same(saved)) throw new PieceError('PIECE.CONFLICT');
      return toView(saved);
    },
    async listPieces(caller, artisan) {
      const maker = await deps.artisans().viewArtisan(caller, artisan);
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'piece.view',
        scope: { cluster: maker.clusterId },
      });
      const { rows } = await pool.query<PieceRow>(
        `SELECT ${columns} ${fromPiece}
          WHERE p.artisan_id = $1 AND p.is_synthetic = $2
          ORDER BY p.created_at DESC, p.piece_id DESC`,
        [fromDisplayId('artisan', artisan), authority.context.isSynthetic],
      );
      return rows.map(toView);
    },
    async viewPiece(caller, piece) {
      if (!isDisplayId('piece', piece)) throw new PieceError('PIECE.UNKNOWN');
      const row = await read(fromDisplayId('piece', piece));
      if (row === undefined) throw new PieceError('PIECE.UNKNOWN');
      const authority = await authorise(deps.access(), {
        caller,
        permission: 'piece.view',
        scope: { cluster: row.cluster_id },
      });
      if (row.is_synthetic !== authority.context.isSynthetic) throw new PieceError('PIECE.UNKNOWN');
      return toView(row);
    },
  };
}

function check(input: NewPiece): void {
  const positive = (value: number) =>
    Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
  const dims = input.dimensionsMm;
  if (
    !isUuidV7(input.pieceId) ||
    !isDisplayId('artisan', input.artisan) ||
    !isDisplayId('craft', input.craft) ||
    !['hub_held', 'village_held'].includes(input.stockPosture) ||
    !input.holdRules.every((rule) => (HOLD_RULES as readonly string[]).includes(rule)) ||
    (dims !== null && !(positive(dims.length) && positive(dims.width) && positive(dims.height))) ||
    (input.weightG !== null && !positive(input.weightG))
  ) {
    throw new PieceError('PIECE.BAD_PIECE');
  }
  // A village-held piece has no hold rule: ticking one and keeping it in the village is two answers.
  if (input.stockPosture === 'village_held' && input.holdRules.length > 0) {
    throw new PieceError('PIECE.HOLD_RULE_WITHOUT_HOLD');
  }
}

/** The precedence a version states; a version that states none is refused, not guessed at. */
function precedenceOf(body: unknown): readonly string[] {
  const precedence =
    typeof body === 'object' && body !== null && 'precedence' in body ? body.precedence : null;
  if (!Array.isArray(precedence) || !precedence.every((rule) => typeof rule === 'string')) {
    throw new PieceError('PIECE.HOLD_RULES_UNREADABLE');
  }
  return precedence;
}
