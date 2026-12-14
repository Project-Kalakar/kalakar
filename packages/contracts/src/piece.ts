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

/**
 * The path a tag's QR code points at, below the shop's own address (DM-07 §08: `/verify/<reference>`).
 * The address itself is the domain, still to be chosen (task 1.67).
 */
export function verifyPath(reference: string): string {
  return `/verify/${reference}`;
}

/** How a tag leaves the piece (DM-06 §07): replaced by a reprint, damaged, or destroyed. */
export const TAG_ENDINGS = ['replaced', 'damaged', 'destroyed'] as const;
export type TagEnding = (typeof TAG_ENDINGS)[number];

/**
 * The `TAG.` codes a retired tag carries. The founder's three (decision 0079) only say how the tag
 * ended, so each goes with its own ending and no other. A code that gives a cause is added to
 * `TAG_RETIREMENT_REASONS` when somebody writes it, never invented.
 */
export const TAG_ENDING_REASONS = {
  replaced: 'TAG.REPLACED',
  damaged: 'TAG.DAMAGED',
  destroyed: 'TAG.DESTROYED',
} as const satisfies Readonly<Record<TagEnding, string>>;
export const TAG_RETIREMENT_REASONS: readonly string[] = Object.values(TAG_ENDING_REASONS);
/** A labelled synthetic code (§B14), accepted from test accounts only. */
export const SYNTHETIC_TAG_REASONS = ['TAG.SYNTHETIC_REASON'] as const;

/**
 * DM-06 §15 item 5: the condition codes (and a not-ready report's reasons) are not written yet.
 * Empty until operations writes them with the QC checklists, so no real note can be recorded
 * (decision 0058). Codes are added here, never invented.
 */
export const CONDITION_REASON_CODES: readonly string[] = [];
export const NOT_READY_REASON_CODES: readonly string[] = [];
/** A withdrawn piece's `PIECE.` reason (DM-06 §03): none written yet, so empty (decision 0065). */
export const RETIREMENT_REASON_CODES: readonly string[] = [];
export const SYNTHETIC_RETIREMENT_CODES = ['PIECE.SYNTHETIC_WITHDRAWAL'] as const;
/** Labelled synthetic codes (§B14), accepted from test accounts only. */
export const SYNTHETIC_CONDITION_CODES = ['COND.SYNTHETIC_CODE'] as const;
export const SYNTHETIC_NOT_READY_CODES = ['READY.SYNTHETIC_REASON'] as const;

export const CONDITION_NOTE_TYPES = [
  'intake',
  'damage',
  'natural_variation',
  'repair',
  'return_inspection',
] as const;
export type ConditionNoteType = (typeof CONDITION_NOTE_TYPES)[number];
export const CONDITION_SEVERITIES = ['none', 'cosmetic', 'minor', 'major'] as const;
export type ConditionSeverity = (typeof CONDITION_SEVERITIES)[number];

/** What a person observed about the object, as recorded: never edited, only superseded (§08). */
export interface ConditionNoteView {
  readonly noteId: string;
  readonly seq: number;
  readonly type: ConditionNoteType;
  readonly severity: ConditionSeverity;
  readonly reasonCode: string;
  /** The photograph a damage note must carry (`asset_…`). */
  readonly asset: string | null;
  readonly supersedes: string | null;
  /** A later note corrects this one. */
  readonly superseded: boolean;
  readonly recordedBy: string;
  readonly occurredAt: Date;
}

/** A maker's report that a piece in the village is ready, or not (DM-06 §08). */
export interface ReadyReportView {
  readonly reportId: string;
  readonly seq: number;
  readonly ready: boolean;
  readonly reasonCode: string | null;
  /** `user_…`: who reported, for the maker named in `onBehalfOf`. */
  readonly actor: string;
  readonly onBehalfOf: string | null;
  /** `reported` when a device supplied the time, `confirmed` when the server saw it. */
  readonly confidence: 'reported' | 'confirmed';
  readonly occurredAt: Date;
  readonly deviceOccurredAt: Date | null;
  readonly clockOffsetMs: number | null;
}

/** The codes this caller may use, and whether they are the labelled synthetic ones. */
export interface EvidenceCodes {
  readonly condition: readonly string[];
  readonly notReady: readonly string[];
  readonly retirement: readonly string[];
  readonly synthetic: boolean;
}

/**
 * DM-18 §04 seeds `pricing.bands` version 1 in ENG-03's database under this fixed ID: blueprint §16's
 * six bands and its floor, with no craft yet in any band. A price typed by a person in stage 1 is
 * recorded under it (decisions 0057, 0066); ENG-03 itself is built in stage 2.
 */
export const PRICING_BANDS_V1 = {
  ruleVersionId: '019fb970-b840-7000-8000-000000000001',
  label: 'pricing.bands@1',
} as const;

/** The live tag on a piece: a physical sticker with no identifier of its own (DM-06 §07). */
export interface PieceTagView {
  readonly tagId: string;
  readonly seq: number;
  readonly printedAt: Date;
  /** `user_…`: who printed it, never a name. */
  readonly printedBy: string;
}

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
  /** The approved primary photograph (`asset_…`), from Media's AssetApproved. */
  readonly primaryAsset: string | null;
  /** The shop price in paise, whole rupees, and the pricing version it was set under. */
  readonly shopPriceMinor: string | null;
  readonly pricingVersion: string | null;
  /**
   * What its maker is paid for it, in paise, whole rupees: their rate for the craft, pinned when it was
   * agreed (DM-06 §07). Null until then.
   */
  readonly agreedPayoutMinor: string | null;
  /** The sticker on the piece now, or null; a tag carries the reference and nothing of its own. */
  readonly tag: PieceTagView | null;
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
  /**
   * Records that a tag carrying the piece's reference was printed and put on it (task 1.37). The
   * caller makes the tag's ID once and sends it again on a retry. Refused while the reference has not
   * been minted, and while another tag is live: a reprint retires that one.
   */
  readonly printTag: (
    caller: Caller,
    input: { readonly piece: string; readonly tagId: string },
  ) => Promise<PieceView>;
  /** Retires the live tag, for a reason, and records its replacement: the same reference, always. */
  readonly reprintTag: (
    caller: Caller,
    input: {
      readonly piece: string;
      readonly tagId: string;
      readonly ending: TagEnding;
      readonly reasonCode: string;
    },
  ) => Promise<PieceView>;
  /**
   * A report that the piece is ready in the village, or not (task 1.38). A report captured on a
   * phone carries the phone's time and what its clock read when it was sent; the server measures
   * how far out it was.
   */
  readonly reportReady: (
    caller: Caller,
    input: {
      readonly piece: string;
      readonly reportId: string;
      readonly ready: boolean;
      readonly reasonCode: string | null;
      readonly device: { readonly occurredAt: Date; readonly clockAt: Date } | null;
    },
  ) => Promise<ReadyReportView>;
  readonly listReadyReports: (caller: Caller, piece: string) => Promise<readonly ReadyReportView[]>;
  /** A condition note; a correction cites the note it supersedes (task 1.38, DM-06 §08). */
  readonly recordConditionNote: (
    caller: Caller,
    input: {
      readonly piece: string;
      readonly noteId: string;
      readonly type: ConditionNoteType;
      readonly severity: ConditionSeverity;
      readonly reasonCode: string;
      readonly asset: string | null;
      readonly supersedes: string | null;
    },
  ) => Promise<ConditionNoteView>;
  readonly listConditionNotes: (
    caller: Caller,
    piece: string,
  ) => Promise<readonly ConditionNoteView[]>;
  readonly evidenceCodes: (caller: Caller) => Promise<EvidenceCodes>;
  /**
   * draft → documented (task 1.39): the record is complete enough to be offered, which needs the
   * verification reference and an approved primary photograph. The price is set at listing.
   */
  readonly completeDocumentation: (caller: Caller, piece: string) => Promise<PieceView>;
  /**
   * A shop price typed by a person (task 1.46, decision 0057), in paise, whole rupees: never below
   * the maker's agreed payout. No band covers any craft yet, so it is always outside the rules and
   * needs step-up (the permission's own terms).
   */
  readonly setPrice: (
    caller: Caller,
    input: { readonly piece: string; readonly priceMinor: string },
  ) => Promise<PieceView>;
  /**
   * Pins the maker's payout for this piece: their rate for its craft in force today, from SVC-02, and
   * that rate's version (DM-06 §07, DM-00 §19). Once agreed it stays, whatever the rate does later.
   */
  readonly agreePayout: (caller: Caller, piece: string) => Promise<PieceView>;
  /** Withdraws a piece for a `PIECE.` reason: it is retired, never deleted (DM-06 §03). */
  readonly retirePiece: (
    caller: Caller,
    input: { readonly piece: string; readonly reasonCode: string },
  ) => Promise<PieceView>;
  /** The retirement codes this caller may use, and whether they are the synthetic ones. */
  readonly tagCodes: (
    caller: Caller,
  ) => Promise<{ readonly reasons: readonly string[]; readonly synthetic: boolean }>;
}

export const PIECE_DESK = contract<PieceContract>('piece.desk');

/** What a buyer is told of a piece: one of one, so a word, never a count (brief, fact 3). */
export type PublicAvailability = 'available' | 'reserved' | 'sold';

/** A piece as the buyer site shows it: only once listed, and its page stays up once sold. */
export interface PublicPiece {
  readonly piece: string;
  readonly availability: PublicAvailability;
  /** When it found a home, for a sold piece. */
  readonly soldAt: Date | null;
  /** At the hub, or still with its maker: what sets the delivery promise. */
  readonly heldAt: 'hub' | 'maker';
  /** Paise, whole rupees. */
  readonly shopPriceMinor: string | null;
  readonly verificationRef: string | null;
  readonly primaryAsset: string | null;
  readonly dimensionsMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  } | null;
  readonly weightG: number | null;
  readonly isSynthetic: boolean;
}

/** What the buyer site asks of Piece without an account. */
export interface PiecePageContract {
  /** The pieces of these IDs that a buyer may see; others are left out. */
  readonly pieces: (
    pieces: readonly string[],
    view: { readonly includeSynthetic: boolean },
  ) => Promise<readonly PublicPiece[]>;
}

export const PIECE_PAGE = contract<PiecePageContract>('piece.page');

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
  primaryAsset: z.string().nullable(),
  shopPriceMinor: z.string().nullable(),
  pricingVersion: z.string().nullable(),
  agreedPayoutMinor: z.string().nullable(),
  tag: z
    .object({ tagId: z.uuidv7(), seq: z.int().min(1), printedAt: instant, printedBy: z.string() })
    .nullable(),
  createdAt: instant,
});
export const tagPrint = z.strictObject({ piece: pieceRefWire, tagId: z.uuidv7() });
export const tagReprint = z.strictObject({
  piece: pieceRefWire,
  tagId: z.uuidv7(),
  ending: z.enum(TAG_ENDINGS),
  reasonCode: z.string().regex(/^[A-Z]+\.[A-Z_]+$/),
});
export const tagCodesWire = z.object({ reasons: z.array(z.string()), synthetic: z.boolean() });
const reasonCodeWire = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
export const readyReportEntry = z.strictObject({
  piece: pieceRefWire,
  reportId: z.uuidv7(),
  ready: z.boolean(),
  reasonCode: reasonCodeWire.nullable(),
  device: z.strictObject({ occurredAt: instant, clockAt: instant }).nullable(),
});
export const readyReportWire = z.object({
  reportId: z.uuidv7(),
  seq: z.int().min(1),
  ready: z.boolean(),
  reasonCode: reasonCodeWire.nullable(),
  actor: z.string(),
  onBehalfOf: z.string().nullable(),
  confidence: z.enum(['reported', 'confirmed']),
  occurredAt: instant,
  deviceOccurredAt: instant.nullable(),
  clockOffsetMs: z.int().nullable(),
});
export const conditionNoteEntry = z.strictObject({
  piece: pieceRefWire,
  noteId: z.uuidv7(),
  type: z.enum(CONDITION_NOTE_TYPES),
  severity: z.enum(CONDITION_SEVERITIES),
  reasonCode: reasonCodeWire,
  asset: z
    .string()
    .regex(/^asset_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
    .nullable(),
  supersedes: z.uuidv7().nullable(),
});
export const conditionNoteWire = z.object({
  noteId: z.uuidv7(),
  seq: z.int().min(1),
  type: z.enum(CONDITION_NOTE_TYPES),
  severity: z.enum(CONDITION_SEVERITIES),
  reasonCode: reasonCodeWire,
  asset: z.string().nullable(),
  supersedes: z.uuidv7().nullable(),
  superseded: z.boolean(),
  recordedBy: z.string(),
  occurredAt: instant,
});
export const evidenceCodesWire = z.object({
  condition: z.array(z.string()),
  notReady: z.array(z.string()),
  retirement: z.array(z.string()),
  synthetic: z.boolean(),
});
export const pieceRetirement = z.strictObject({ piece: pieceRefWire, reasonCode: reasonCodeWire });
export const piecePrice = z.strictObject({
  piece: pieceRefWire,
  priceMinor: z.string().regex(/^[1-9][0-9]{0,11}00$/),
});
export const pieceLookup = z.strictObject({ piece: pieceRefWire });
export const piecesOfArtisan = z.strictObject({ artisan: artisanRefWire });
