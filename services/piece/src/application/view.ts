import { PRICING_BANDS_V1, type HoldRule, type PieceView } from '@kalakar/contracts';
import type { Tx } from '@kalakar/db';
import { toDisplayId, type Id } from '@kalakar/ids';

/** A piece as its row and its live tag hold it. */
export interface PieceRow {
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
  primary_asset_approved_id: string | null;
  /** bigint: `packages/db` reads an int8 as a bigint. */
  shop_price_minor: bigint | null;
  pricing_rule_version_ref: string | null;
  agreed_payout_minor: bigint | null;
  payout_rate_version_ref: string | null;
  is_synthetic: boolean;
  created_at: Date;
  tag_id: string | null;
  tag_seq: number | null;
  tag_printed_at: Date | null;
  tag_printed_by: string | null;
}

export const columns = `p.piece_id, p.display_id, p.artisan_id, p.craft_id, p.cluster_id, p.state,
  p.state_changed_at, p.location, p.location_changed_at, p.stock_posture, p.hold_rule,
  r.version_no AS hold_version, p.length_mm, p.width_mm, p.height_mm, p.weight_g,
  p.verification_ref, p.primary_asset_approved_id, p.shop_price_minor,
  p.pricing_rule_version_ref, p.agreed_payout_minor, p.payout_rate_version_ref, p.is_synthetic, p.created_at, t.piece_tag_id AS tag_id, t.tag_seq,
  t.printed_at AS tag_printed_at, t.printed_by AS tag_printed_by`;
export const fromPiece = `FROM app.piece p LEFT JOIN app.rule_version r
  ON r.rule_version_id = p.hold_rule_version_ref
  LEFT JOIN app.piece_tag t ON t.piece_id = p.piece_id AND t.status = 'active'`;

export function toView(row: PieceRow): PieceView {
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
    primaryAsset:
      row.primary_asset_approved_id === null
        ? null
        : toDisplayId('asset', row.primary_asset_approved_id as Id<'asset'>),
    shopPriceMinor: row.shop_price_minor?.toString() ?? null,
    pricingVersion:
      row.pricing_rule_version_ref === PRICING_BANDS_V1.ruleVersionId
        ? PRICING_BANDS_V1.label
        : row.pricing_rule_version_ref,
    agreedPayoutMinor: row.agreed_payout_minor?.toString() ?? null,
    tag:
      row.tag_id === null || row.tag_seq === null || row.tag_printed_at === null
        ? null
        : {
            tagId: row.tag_id,
            seq: row.tag_seq,
            printedAt: row.tag_printed_at,
            printedBy: row.tag_printed_by ?? '',
          },
    createdAt: row.created_at,
  };
}

/** One piece by its key, with its live tag; inside a transaction or on the pool. */
export async function readPiece(
  db: Pick<Tx, 'query'>,
  pieceId: string,
): Promise<PieceRow | undefined> {
  const { rows } = await db.query<PieceRow>(
    `SELECT ${columns} ${fromPiece} WHERE p.piece_id = $1`,
    [pieceId],
  );
  return rows[0];
}
