import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { craftRefWire } from './artisan.js';
import { pieceRefWire } from './piece.js';
import { contract } from './registry.js';

/**
 * DM-07 §13 item 2: the `GI.` codes a claim's basis, a refusal and a withdrawal must carry are not
 * written yet, and only the people who visit clusters can write them. Until operations does, these
 * are empty, and no real claim can be made (decision 0061). Codes are added here, never invented.
 */
export const GI_CLAIM_BASES: readonly string[] = [];
export const GI_REFUSAL_REASONS: readonly string[] = [];
export const GI_WITHDRAWAL_REASONS: readonly string[] = [];

/**
 * Clearly labelled synthetic codes (§B14), accepted from test accounts only, so that tests and the
 * development console can make a claim before the real codes exist. Never shown in production.
 */
export const SYNTHETIC_GI_CODES = {
  bases: ['GI.SYNTHETIC_BASIS'],
  refusals: ['GI.SYNTHETIC_REFUSAL'],
  withdrawals: ['GI.SYNTHETIC_WITHDRAWAL'],
} as const;

export type GiRegistrationStatus = 'registered' | 'lapsed' | 'removed';
export type GiDecision = 'claimed' | 'verified' | 'refused' | 'withdrawn';

/** One link of a piece's chain, as staff see it. `payload` is never shown: it is not evidence. */
export interface ProvenanceLinkView {
  /** Short display hints from stored entries. Only the database checks the whole record. */
  readonly previousPrefix: string | null;
  readonly entryPrefix: string;
  readonly seq: number;
  readonly type: string;
  readonly occurredAt: Date;
  readonly recordedAt: Date;
  readonly reasonCode: string | null;
  /** `user_…` or `system:…`: who typed, never a name. */
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly confidence: 'reported' | 'confirmed';
  /** The picture a MakingRecorded link cites (`asset_…`). */
  readonly asset: string | null;
}

/** A Geographical Indication registration: the Registry's facts, as staff typed them from it. */
export interface GiRegistrationView {
  readonly registration: string;
  readonly registrationNumber: string;
  readonly applicationNumber: string;
  readonly giName: string;
  readonly giClass: number;
  readonly goodsDescription: string;
  readonly protectedScope: string;
  readonly registeredProprietor: string;
  readonly territory: string;
  readonly journalNumber: string;
  readonly craft: string;
  readonly status: GiRegistrationStatus;
  /** Calendar days (DM-00 §07): `YYYY-MM-DD`. */
  readonly registeredOn: string;
  readonly validUntil: string;
}

export interface NewGiRegistration {
  /** Made by the caller once and sent again on a retry. */
  readonly registration: string;
  readonly registrationNumber: string;
  readonly applicationNumber: string;
  readonly giName: string;
  readonly giClass: number;
  readonly goodsDescription: string;
  readonly protectedScope: string;
  readonly registeredProprietor: string;
  readonly territory: string;
  readonly journalNumber: string;
  readonly craft: string;
  readonly registeredOn: string;
  readonly validUntil: string;
}

/** What may move on a registration: a lapse, a renewal, a removal (DM-07 §07). */
export interface GiRegistrationChange {
  readonly registration: string;
  readonly status: GiRegistrationStatus;
  readonly journalNumber: string;
  readonly validUntil: string;
}

/** One row of a piece's claim history: each decision is a row, nothing is edited (DM-07 §07). */
export interface GiClaimView {
  readonly claim: string;
  readonly piece: string;
  readonly registration: string;
  readonly giName: string;
  readonly seq: number;
  readonly decision: GiDecision;
  readonly basis: string;
  readonly claimedBy: string;
  readonly verifiedBy: string | null;
  readonly reasonCode: string | null;
  readonly supersedes: string | null;
  readonly decidedAt: Date | null;
  readonly occurredAt: Date;
}

/** The codes this caller may use, and whether they are the labelled synthetic ones. */
export interface GiCodes {
  readonly bases: readonly string[];
  readonly refusals: readonly string[];
  readonly withdrawals: readonly string[];
  readonly synthetic: boolean;
}

/** A piece's provenance, as staff see it. */
export interface ProvenanceView {
  readonly artisan: string;
  readonly craft: string;
  readonly piece: string;
  readonly chain: string;
  readonly verificationRef: string;
  readonly mintedAt: Date;
  readonly links: readonly ProvenanceLinkView[];
  /** The first position that stops adding up, or null when the whole chain verifies (§09). */
  readonly brokenAt: number | null;
  readonly giClaims: readonly GiClaimView[];
}

/** SVC-04, Provenance (DM-07): what staff read and do. */
export interface ProvenanceContract {
  /** Refused with PROVENANCE.NOT_YET while the piece's chain has not been started. */
  readonly viewProvenance: (caller: Caller, pieceOrReference: string) => Promise<ProvenanceView>;
  readonly listGiRegistrations: (caller: Caller) => Promise<readonly GiRegistrationView[]>;
  readonly recordGiRegistration: (
    caller: Caller,
    input: NewGiRegistration,
  ) => Promise<GiRegistrationView>;
  readonly changeGiRegistration: (
    caller: Caller,
    input: GiRegistrationChange,
  ) => Promise<GiRegistrationView>;
  readonly giCodes: (caller: Caller) => Promise<GiCodes>;
  readonly claimGi: (
    caller: Caller,
    input: {
      readonly claim: string;
      readonly piece: string;
      readonly registration: string;
      readonly basis: string;
    },
  ) => Promise<GiClaimView>;
  /** A second person, never the claimant, verifies or refuses (DM-07 §07). */
  readonly decideGiClaim: (
    caller: Caller,
    input: {
      readonly decisionId: string;
      readonly claim: string;
      readonly decision: 'verified' | 'refused';
      readonly reasonCode: string | null;
    },
  ) => Promise<GiClaimView>;
  readonly withdrawGiClaim: (
    caller: Caller,
    input: { readonly withdrawalId: string; readonly claim: string; readonly reasonCode: string },
  ) => Promise<GiClaimView>;
  /** Latest decision per piece and GI registration, with pending decisions first. */
  readonly listGiClaims: (caller: Caller) => Promise<readonly GiClaimView[]>;
  /** The queue of claims waiting for a second pair of eyes. */
  readonly listGiClaimsAwaiting: (caller: Caller) => Promise<readonly GiClaimView[]>;
}

export const PROVENANCE_DESK = contract<ProvenanceContract>('provenance.desk');

/** Who made the piece, as the maker agreed it may be shown (DM-07 §08's four render states). */
export type PublicMaker =
  | {
      readonly kind: 'shown';
      readonly displayName: string;
      readonly village: string | null;
      readonly story: string | null;
    }
  /** "Maker identity withheld at the artisan's request." */
  | { readonly kind: 'withheld'; readonly reason: string }
  /** Never consented: no maker block at all. */
  | { readonly kind: 'none' };

/** The scan-a-tag page (DM-07 §08): everything on it is either public or consented. */
export interface ProvenancePage {
  readonly verificationRef: string;
  /** The piece the tag is on (`piece_…`), for its title and photograph. */
  readonly piece: string;
  readonly craft: string;
  readonly clusterId: string;
  readonly maker: PublicMaker;
  readonly gi: readonly { readonly giName: string; readonly protectedScope: string }[];
  readonly intakeAt: Date | null;
  readonly qualityCheck: string | null;
  readonly dispatchedAt: Date | null;
  /** Work-in-progress pictures the chain cites, and whether each may still be shown. */
  readonly making: readonly {
    readonly seq: number;
    readonly asset: string;
    readonly shown: boolean;
  }[];
  /** The links whose type renders on the public page, in order. */
  readonly history: readonly { readonly type: string; readonly occurredAt: Date }[];
}

/** The public verification page's read: no caller, no account. Null for a reference never issued. */
export interface ProvenancePageContract {
  readonly verify: (typed: string) => Promise<ProvenancePage | null>;
  /** Whether what was typed reads as a reference at all: its check symbol holds (DM-07 §04). */
  readonly wellFormed: (typed: string) => boolean;
  /** The GI registrations of one craft (`craft_…`), word for word as typed from the Registry. */
  readonly registrationsOfCraft: (craft: string) => Promise<readonly PublicGiRegistration[]>;
}

/** A registration as the craft page shows it (brief, page 2): the Registry's facts and status. */
export interface PublicGiRegistration {
  readonly giName: string;
  readonly registrationNumber: string;
  readonly protectedScope: string;
  readonly registeredProprietor: string;
  readonly territory: string;
  readonly status: GiRegistrationStatus;
  readonly validUntil: string;
}

export const PROVENANCE_PAGE = contract<ProvenancePageContract>('provenance.page');

// The console's wire forms.
const instant = z.iso.datetime();
const day = z.iso.date();
const code = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
const text = (max: number) => z.string().trim().min(1).max(max);
export const giRegistrationRefWire = z.uuidv7();
const status = z.enum(['registered', 'lapsed', 'removed']);
const hashPrefix = z.string().regex(/^[0-9a-f]{10}$/);
export const provenanceLinkWire = z.object({
  previousPrefix: hashPrefix.nullable(),
  entryPrefix: hashPrefix,
  seq: z.int().min(1),
  type: z.string(),
  occurredAt: instant,
  recordedAt: instant,
  reasonCode: code.nullable(),
  actor: z.string(),
  onBehalfOf: z.string().nullable(),
  confidence: z.enum(['reported', 'confirmed']),
  asset: z.string().nullable(),
});
export const giClaimWire = z.object({
  claim: z.uuidv7(),
  piece: pieceRefWire,
  registration: giRegistrationRefWire,
  giName: z.string(),
  seq: z.int().min(1),
  decision: z.enum(['claimed', 'verified', 'refused', 'withdrawn']),
  basis: code,
  claimedBy: z.string(),
  verifiedBy: z.string().nullable(),
  reasonCode: code.nullable(),
  supersedes: z.uuidv7().nullable(),
  decidedAt: instant.nullable(),
  occurredAt: instant,
});
export const provenanceWire = z.object({
  artisan: z.string().regex(/^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  craft: craftRefWire,
  checkedAt: instant,
  piece: pieceRefWire,
  chain: z.string().regex(/^prov_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
  verificationRef: z.string().regex(/^[0-9A-HJKMNP-TV-Z]{12}$/),
  mintedAt: instant,
  links: z.array(provenanceLinkWire),
  brokenAt: z.int().min(1).nullable(),
  giClaims: z.array(giClaimWire),
});
export const giRegistrationWire = z.object({
  registration: giRegistrationRefWire,
  registrationNumber: z.string(),
  applicationNumber: z.string(),
  giName: z.string(),
  giClass: z.int().min(1).max(45),
  goodsDescription: z.string(),
  protectedScope: z.string(),
  registeredProprietor: z.string(),
  territory: z.string(),
  journalNumber: z.string(),
  craft: craftRefWire,
  status,
  registeredOn: day,
  validUntil: day,
});
export const newGiRegistrationWire = z.strictObject({
  registration: giRegistrationRefWire,
  registrationNumber: text(60),
  applicationNumber: text(60),
  giName: text(200),
  giClass: z.int().min(1).max(45),
  goodsDescription: text(2000),
  protectedScope: text(2000),
  registeredProprietor: text(300),
  territory: text(1000),
  journalNumber: text(60),
  craft: craftRefWire,
  registeredOn: day,
  validUntil: day,
});
export const giRegistrationChangeWire = z.strictObject({
  registration: giRegistrationRefWire,
  status,
  journalNumber: text(60),
  validUntil: day,
});
export const giCodesWire = z.object({
  bases: z.array(code),
  refusals: z.array(code),
  withdrawals: z.array(code),
  synthetic: z.boolean(),
});
export const giClaimEntry = z.strictObject({
  claim: z.uuidv7(),
  piece: pieceRefWire,
  registration: giRegistrationRefWire,
  basis: code,
});
export const giClaimDecision = z.strictObject({
  decisionId: z.uuidv7(),
  claim: z.uuidv7(),
  decision: z.enum(['verified', 'refused']),
  reasonCode: code.nullable(),
});
export const giClaimWithdrawal = z.strictObject({
  withdrawalId: z.uuidv7(),
  claim: z.uuidv7(),
  reasonCode: code,
});
