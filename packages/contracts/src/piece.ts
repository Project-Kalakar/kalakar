import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { artisanRefWire, craftRefWire } from './artisan.js';
import { contract } from './registry.js';

/** DM-06 §09's four hub-hold rules, in their order of precedence: the first that applies is kept. */
export const HOLD_RULES = ['corporate_stock', 'high_value', 'fragile', 'proven_seller'] as const;
export type HoldRule = (typeof HOLD_RULES)[number];

export type PieceState =
  | 'draft'
  | 'documented'
  | 'listed'
  | 'reserved'
  | 'sold'
  | 'in_fulfilment'
  | 'dispatched'
  | 'delivered'
  | 'returned'
  | 'rejected'
  | 'retired'
  | 'written_off';
export type PieceLocation =
  | 'with_artisan'
  | 'in_transit_inbound'
  | 'at_hub'
  | 'with_courier'
  | 'with_customer'
  | 'in_transit_return'
  | 'unknown';

/** The version of `hold.rules` a piece is classified under, and whether two people approved it. */
export interface HoldRulesView {
  /** The version in force now, or null until two founders have approved one (decision 0041). */
  readonly inForce: { readonly version: number; readonly since: Date } | null;
  /** The version this release knows how to propose, and its body's SHA-256. */
  readonly proposable: { readonly version: number; readonly bodyHash: string } | null;
}

export interface NewPiece {
  /** Made by the caller once, and sent again on a retry: the same piece, never a second. */
  readonly pieceId: string;
  readonly artisan: string;
  readonly craft: string;
  /** DM-06 §09: hub-held when a hold rule applies, otherwise kept in the village. */
  readonly stockPosture: 'hub_held' | 'village_held';
  /** Which of the four rules a person ticked; the first by precedence is recorded. */
  readonly holdRules: readonly HoldRule[];
  readonly dimensionsMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly weightG: number | null;
}

/** A piece as staff see it: its two axes apart, and nothing about a person. */
export interface PieceView {
  readonly piece: string;
  readonly artisan: string;
  readonly craft: string;
  readonly clusterId: string;
  readonly state: PieceState;
  readonly stateChangedAt: Date;
  readonly location: PieceLocation;
  readonly locationChangedAt: Date;
  readonly stockPosture: 'hub_held' | 'village_held' | 'made_to_order';
  readonly holdRule: HoldRule | null;
  readonly holdRulesVersion: number | null;
  readonly dimensionsMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly weightG: number | null;
  readonly verificationRef: string | null;
  readonly createdAt: Date;
}

/** SVC-03, the piece record (DM-06). */
export interface PieceContract {
  readonly holdRules: (caller: Caller) => Promise<HoldRulesView>;
  /** One founder asks for the version this release proposes; the other approves it (0041, 0056). */
  readonly requestHoldRules: (
    caller: Caller,
    justification: string,
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  /** The one who asked puts it in force once approved; Identity spends the approval. */
  readonly activateHoldRules: (caller: Caller, approvalId: string) => Promise<HoldRulesView>;
  readonly createPiece: (caller: Caller, input: NewPiece) => Promise<PieceView>;
  readonly listPieces: (caller: Caller, artisan: string) => Promise<readonly PieceView[]>;
  readonly viewPiece: (caller: Caller, piece: string) => Promise<PieceView>;
}

export const PIECE_DESK = contract<PieceContract>('piece.desk');

// The console's wire forms. DM-06 sets no bound on a measurement but a positive integer column.
const INT_MAX = 2_147_483_647;
const instant = z.iso.datetime();
export const pieceRefWire = z.string().regex(/^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const dimensions = z
  .strictObject({
    length: z.int().min(1).max(INT_MAX),
    width: z.int().min(1).max(INT_MAX),
    height: z.int().min(1).max(INT_MAX),
  })
  .nullable();
export const holdRulesWire = z.object({
  inForce: z.object({ version: z.int(), since: instant }).nullable(),
  proposable: z.object({ version: z.int(), bodyHash: z.string() }).nullable(),
});
export const holdRulesRequest = z.strictObject({
  justification: z.string().trim().min(10).max(500),
});
export const holdRulesActivation = z.strictObject({ approvalId: z.uuidv7() });
export const newPieceWire = z.strictObject({
  pieceId: z.uuidv7(),
  artisan: artisanRefWire,
  craft: craftRefWire,
  stockPosture: z.enum(['hub_held', 'village_held']),
  holdRules: z.array(z.enum(HOLD_RULES)).max(4),
  dimensionsMm: dimensions,
  weightG: z.int().min(1).max(INT_MAX).nullable(),
});
export const pieceWire = z.object({
  piece: pieceRefWire,
  artisan: artisanRefWire,
  craft: craftRefWire,
  clusterId: z.uuidv7(),
  state: z.string(),
  stateChangedAt: instant,
  location: z.string(),
  locationChangedAt: instant,
  stockPosture: z.enum(['hub_held', 'village_held', 'made_to_order']),
  holdRule: z.enum(HOLD_RULES).nullable(),
  holdRulesVersion: z.int().nullable(),
  dimensionsMm: dimensions,
  weightG: z.int().nullable(),
  verificationRef: z.string().nullable(),
  createdAt: instant,
});
export const pieceLookup = z.strictObject({ piece: pieceRefWire });
export const piecesOfArtisan = z.strictObject({ artisan: artisanRefWire });
