import type { Money } from '@kalakar/money';
import type { Caller } from '@kalakar/permissions';
import type { ConsentInput, ConsentState, Personal } from '@kalakar/privacy';
import { sealedFieldEntry, type FieldPublicKey, type SealedFieldEntry } from './field.js';
import { z } from 'zod';
import { contract } from './registry.js';

export interface Cluster {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly stateCode: string;
  readonly district: string;
  /** ISO weekday, Monday = 1. */
  readonly batchWeekday: number;
  readonly status: 'active' | 'paused' | 'closed';
  readonly statusReasonCode: string | null;
  readonly openedAt: string;
}

export interface RegistrationSwitch {
  readonly engaged: boolean;
  readonly changedBy: string | null;
  /** Preserve the database clock's microseconds as the expected version on writes. */
  readonly changedAt: string | null;
  readonly reason: string | null;
}

export interface ArtisanContract {
  readonly registrationSwitch: (caller: Caller) => Promise<RegistrationSwitch>;
  readonly setRegistrationSwitch: (
    caller: Caller,
    input: {
      readonly expectedAt: string;
      readonly engaged: boolean;
      readonly reason: string;
    },
  ) => Promise<RegistrationSwitch>;
  readonly listClusters: (caller: Caller) => Promise<readonly Cluster[]>;
  /** F-05 reads this before accepting a submission. F-04 does not depend on it. */
  readonly selfRegistrationOpen: () => Promise<boolean>;
  readonly captureFieldApplicant: (caller: Caller, input: FieldApplicant) => Promise<Applicant>;
  /** Only the relation to the current visitor, never another staff member’s identifier. */
  readonly listApplicants: (
    caller: Caller,
    clusterId: string,
  ) => Promise<readonly (Applicant & { readonly visitedByCaller: boolean })[]>;
  readonly approveApplicant: (
    caller: Caller,
    input: { readonly applicantId: string; readonly village: string },
  ) => Promise<string>;
  readonly rejectApplicant: (
    caller: Caller,
    input: { readonly applicantId: string; readonly reasonCode: string },
  ) => Promise<void>;
  /** The verified makers of one cluster, newest first: nothing that names, reaches or places them. */
  readonly listArtisans: (caller: Caller, clusterId: string) => Promise<readonly ArtisanSummary[]>;
  readonly viewArtisan: (caller: Caller, artisan: string) => Promise<ArtisanView>;
  readonly listCrafts: (caller: Caller, artisan: string) => Promise<readonly ArtisanCraft[]>;
  readonly setCraft: (caller: Caller, input: SetArtisanCraft) => Promise<ArtisanCraft>;
  readonly signAgreement: (caller: Caller, input: SignedAgreement) => Promise<Agreement>;
  readonly listAgreements: (caller: Caller, artisan: string) => Promise<readonly Agreement[]>;
  readonly recordConsent: (
    caller: Caller,
    input: Omit<ConsentInput, 'subject' | 'purpose'> & {
      readonly artisan: string;
      readonly purpose: ArtisanConsentPurpose;
    },
  ) => Promise<ConsentState>;
  readonly listConsentReferences: (
    caller: Caller,
    artisan: string,
  ) => Promise<readonly ArtisanConsentReference[]>;
  readonly listPayoutRates: (
    caller: Caller,
    input: { readonly artisan: string; readonly craft: string },
  ) => Promise<readonly PayoutRate[]>;
  readonly requestPayoutDecrease: (
    caller: Caller,
    input: PayoutRateTerms,
    justification: string,
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  readonly recordPayoutRate: (
    caller: Caller,
    input: PayoutRateTerms,
    approvalId?: string,
  ) => Promise<PayoutRate>;
  readonly setStatus: (
    caller: Caller,
    input: {
      readonly artisan: string;
      readonly status: ArtisanStatus;
      readonly reasonCode: string | null;
    },
  ) => Promise<void>;
  readonly setPublicProfile: (
    caller: Caller,
    artisan: string,
    profile: ArtisanPublicProfile,
  ) => Promise<void>;
  /** One applicant's name and phone, when asked, after step-up; each reading logged (0042). */
  readonly applicantContact: (caller: Caller, applicantId: string) => Promise<PersonContact>;
  /** One verified artisan's name and phone, the same way (0042). */
  readonly artisanContact: (caller: Caller, artisan: string) => Promise<PersonContact>;
  /** A link the console's browser sends one agreement's scan to, in Artisan's own bucket (0044). */
  readonly prepareAgreementScan: (
    caller: Caller,
    input: {
      readonly artisan: string;
      readonly agreementId: string;
      readonly contentType: ScanType;
      readonly bytes: number;
    },
  ) => Promise<{ readonly uploadUrl: string; readonly expiresAt: Date }>;
  /** Records the agreement once its scan is there; Artisan says where the scan is, not the caller. */
  readonly recordAgreement: (caller: Caller, input: AgreementEntry) => Promise<Agreement>;
  /** What a visitor's phone needs to capture applicants in one cluster with no signal (1.76). */
  readonly fieldKit: (caller: Caller, clusterId: string) => Promise<FieldKit>;
  /** One applicant captured with no signal, sent by the person who captured it (1.76, 0055). */
  readonly captureSealedApplicant: (caller: Caller, sealed: SealedFieldEntry) => Promise<Applicant>;
  /** A brief link to one scan, for the founders only, after step-up; each opening audited (0044). */
  readonly openAgreementScan: (
    caller: Caller,
    input: { readonly artisan: string; readonly agreementId: string },
  ) => Promise<{ readonly url: string; readonly expiresAt: Date }>;
}

/** A phone's kit for one cluster: Artisan's public field key, and whose phone it is. */
export interface FieldKit {
  readonly clusterId: string;
  readonly clusterName: string;
  readonly visitor: string;
  readonly publicKey: FieldPublicKey;
  readonly keyId: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
}

/** What a signed agreement's scan may be (decision 0044). */
export const AGREEMENT_SCAN_TYPES = ['application/pdf', 'image/jpeg', 'image/png'] as const;
export type ScanType = (typeof AGREEMENT_SCAN_TYPES)[number];
/** The largest scan Artisan takes (decision 0054). */
export const AGREEMENT_SCAN_MAX_BYTES = 20 * 1024 * 1024;

/** An agreement as the console records it: the scan it sent, never where it is kept. */
export interface AgreementEntry extends Omit<SignedAgreement, 'documentRef'> {
  readonly scanBytes: number;
  readonly scanType: ScanType;
}

/** Read from the vault for one request and kept nowhere. Null where the vault has erased it. */
export interface PersonContact {
  readonly fullName: Personal | null;
  readonly phone: Personal | null;
}

export type ArtisanStatus = 'active' | 'paused' | 'retired' | 'suspended';

export interface ArtisanPublicProfile {
  readonly displayName: string | null;
  readonly village: string | null;
  readonly story: string | null;
}

export interface ArtisanSummary {
  readonly artisan: string;
  readonly status: ArtisanStatus;
  readonly statusReasonCode: string | null;
  readonly primaryCraft: string | null;
  readonly verifiedAt: Date;
}

/**
 * One maker as the console shows them. The public profile is what the shop shows under the
 * maker's consent; withdrawal clears it, so it is never more than is already public.
 */
export interface ArtisanView extends ArtisanSummary {
  readonly clusterId: string;
  readonly publicProfile: ArtisanPublicProfile;
}

export interface PayoutRateTerms {
  readonly artisan: string;
  readonly craft: string;
  readonly rateId: string;
  readonly rate: Money;
  readonly traderBenchmark: Money | null;
  readonly agreementId: string | null;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly reasonCode: string | null;
}

export interface PayoutRate extends PayoutRateTerms {
  readonly sequence: number;
  readonly changeKind: 'initial' | 'increase' | 'decrease' | 'correction';
  readonly approvedBy: string | null;
}

export const ARTISAN_CONSENT_PURPOSES = ['platform_display', 'press', 'likeness'] as const;
export type ArtisanConsentPurpose = (typeof ARTISAN_CONSENT_PURPOSES)[number];

export interface ArtisanConsentReference extends ConsentState {
  readonly purpose: ArtisanConsentPurpose;
  readonly decidedAt: Date;
}

export interface SignedAgreement {
  readonly artisan: string;
  readonly agreementId: string;
  readonly templateVersion: string;
  readonly locale: 'hi-IN' | 'en-IN' | 'bn-IN' | 'ta-IN';
  readonly documentHash: string;
  readonly documentRef: string;
  readonly signedForm: 'paper' | 'digital';
  readonly explainedVerbally: boolean;
  readonly copiesLeftWithArtisan: number;
  readonly signedAt: Date;
}

export interface Agreement extends Omit<SignedAgreement, 'documentRef'> {
  readonly version: number;
  readonly status: 'active' | 'superseded' | 'terminated';
}

export interface ArtisanCraft {
  readonly craft: string;
  readonly isPrimary: boolean;
  readonly yearsInCraft: number | null;
  readonly retiredAt: Date | null;
}

export interface SetArtisanCraft {
  readonly artisan: string;
  readonly craft: string;
  readonly yearsInCraft: number | null;
  readonly makePrimary?: boolean;
}

export interface FieldApplicant {
  /** The field form mints this UUIDv7 once and keeps it through sync retries (F-04). */
  readonly applicantId: string;
  readonly clusterId: string;
  readonly craft: string;
  readonly phone: Personal;
  readonly fullName: Personal;
  /** The record is captured at the visit (F-04), by the person who saw the work (0033). */
  readonly visitedAt: Date;
  readonly workObserved: boolean;
}

export interface Applicant {
  readonly applicantId: string;
  readonly clusterId: string | null;
  readonly craft: string | null;
  readonly state:
    'received' | 'queued' | 'visited' | 'approved' | 'rejected' | 'withdrawn' | 'duplicate';
  readonly registeredAt: Date;
  readonly visitedAt: Date | null;
}

export const ARTISAN_DESK = contract<ArtisanContract>('artisan.desk');

/**
 * A maker as the buyer site may show them (DM-05 §10): only the fields they agreed to make public,
 * or nothing at all. Never their name as recorded, their phone, their village as recorded or where
 * they live (brief, facts 1 and 2).
 */
export type PublicMakerProfile =
  | {
      readonly kind: 'shown';
      readonly displayName: string;
      readonly village: string | null;
      readonly story: string | null;
    }
  | { readonly kind: 'not_shown' };

export interface PublicArtisan {
  readonly artisan: string;
  readonly maker: PublicMakerProfile;
  /** The crafts they practise now (`craft_…`), the primary one first. */
  readonly crafts: readonly string[];
  readonly isSynthetic: boolean;
}

/** What the buyer site asks of Artisan without an account. */
export interface ArtisanPageContract {
  /** The makers of these IDs; one never verified, or suspended, is left out. */
  readonly makers: (
    artisans: readonly string[],
    view: { readonly includeSynthetic: boolean },
  ) => Promise<readonly PublicArtisan[]>;
}

export const ARTISAN_PAGE = contract<ArtisanPageContract>('artisan.page');

// The console's wire forms (checklist 1.74). An instant is ISO text and an amount is a string of
// paise, because JSON numbers are doubles. A signed agreement's scan reference never leaves SVC-02.
const uuidV7 = z.uuidv7();
const instant = z.iso.datetime();
const reasonCode = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
export const artisanRefWire = z.string().regex(/^artisan_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
export const craftRefWire = z.string().regex(/^craft_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const status = z.enum(['active', 'paused', 'retired', 'suspended']);
const paise = z.strictObject({
  minor: z.string().regex(/^[1-9][0-9]{0,18}$/),
  currency: z.literal('INR'),
});

export const artisanClusterWire = z.object({
  id: uuidV7,
  code: z.string(),
  name: z.string(),
  stateCode: z.string(),
  district: z.string(),
  batchWeekday: z.int(),
  status: z.enum(['active', 'paused', 'closed']),
  statusReasonCode: z.string().nullable(),
  openedAt: z.iso.date(),
});

export const applicantWire = z.object({
  applicantId: uuidV7,
  clusterId: uuidV7.nullable(),
  craft: craftRefWire.nullable(),
  state: z.enum([
    'received',
    'queued',
    'visited',
    'approved',
    'rejected',
    'withdrawn',
    'duplicate',
  ]),
  registeredAt: instant,
  visitedAt: instant.nullable(),
});

export const applicantApproval = z.strictObject({
  applicantId: uuidV7,
  village: z.string().trim().min(1).max(150),
});
export const applicantRejection = z.strictObject({ applicantId: uuidV7, reasonCode });
/**
 * An applicant as the visitor enters them at the visit (F-04, decisions 0033 and 0043). The browser
 * mints the applicant ID once and sends it again on a retry, so a dropped connection makes no second
 * applicant. The vault checks the phone and the name.
 */
export const fieldApplicantEntry = z.strictObject({
  applicantId: uuidV7,
  clusterId: uuidV7,
  craft: craftRefWire,
  fullName: z.string().trim().min(1).max(200),
  phone: z.string().trim().min(1).max(32),
  visitedAt: instant,
  workObserved: z.boolean(),
});
export const clusterLookup = z.strictObject({ clusterId: uuidV7 });
export const artisanLookup = z.strictObject({ artisan: artisanRefWire });
export const applicantLookup = z.strictObject({ applicantId: uuidV7 });
const locale = z.enum(['hi-IN', 'en-IN', 'bn-IN', 'ta-IN']);
const scanType = z.enum(AGREEMENT_SCAN_TYPES);
const scanBytes = z.int().min(1).max(AGREEMENT_SCAN_MAX_BYTES);
export const agreementScanRequest = z.strictObject({
  artisan: artisanRefWire,
  agreementId: uuidV7,
  contentType: scanType,
  bytes: scanBytes,
});
export const agreementScanTicket = z.object({
  uploadUrl: z.url({ protocol: /^https?$/ }),
  expiresAt: instant,
});
/** A signed agreement as the console records it (DM-05 §08, decision 0044). */
export const agreementEntry = z.strictObject({
  artisan: artisanRefWire,
  agreementId: uuidV7,
  templateVersion: z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/),
  locale,
  /** SHA-256 of the rendered PDF that was signed, made in the browser: the PDF is not sent. */
  documentHash: z.string().regex(/^[0-9a-f]{64}$/),
  signedForm: z.enum(['paper', 'digital']),
  explainedVerbally: z.boolean(),
  copiesLeftWithArtisan: z.int().min(1).max(9),
  signedAt: instant,
  scanBytes,
  scanType,
});
export const agreementScanLookup = z.strictObject({ artisan: artisanRefWire, agreementId: uuidV7 });
export const fieldKitRequest = z.strictObject({ clusterId: uuidV7 });
export const fieldKitWire = z.object({
  clusterId: uuidV7,
  clusterName: z.string(),
  visitor: z.string(),
  publicKey: z.object({
    kty: z.literal('EC'),
    crv: z.literal('P-256'),
    x: z.string(),
    y: z.string(),
  }),
  keyId: z.string(),
  issuedAt: instant,
  expiresAt: instant,
});
export const sealedApplicantEntry = sealedFieldEntry;
export const agreementScanLink = z.object({
  url: z.url({ protocol: /^https?$/ }),
  expiresAt: instant,
});
export const personContactWire = z.object({
  fullName: z.string().nullable(),
  phone: z.string().nullable(),
});

const summaryFields = {
  artisan: artisanRefWire,
  status,
  statusReasonCode: z.string().nullable(),
  primaryCraft: craftRefWire.nullable(),
  verifiedAt: instant,
};
export const artisanSummaryWire = z.object(summaryFields);
const publicText = z.string().nullable();
export const artisanProfileWire = z.object({
  displayName: publicText,
  village: publicText,
  story: publicText,
});
export const artisanViewWire = z.object({
  ...summaryFields,
  clusterId: uuidV7,
  publicProfile: artisanProfileWire,
});

export const artisanCraftWire = z.object({
  craft: craftRefWire,
  isPrimary: z.boolean(),
  yearsInCraft: z.int().nullable(),
  retiredAt: instant.nullable(),
});
export const artisanCraftChange = z.strictObject({
  artisan: artisanRefWire,
  craft: craftRefWire,
  yearsInCraft: z.int().min(0).max(90).nullable(),
  makePrimary: z.boolean(),
});

export const agreementWire = z.object({
  agreementId: uuidV7,
  version: z.int(),
  templateVersion: z.string(),
  locale,
  documentHash: z.string().regex(/^[0-9a-f]{64}$/),
  signedForm: z.enum(['paper', 'digital']),
  explainedVerbally: z.boolean(),
  copiesLeftWithArtisan: z.int(),
  status: z.enum(['active', 'superseded', 'terminated']),
  signedAt: instant,
});

const consentPurpose = z.enum(ARTISAN_CONSENT_PURPOSES);
const consentDecision = z.enum(['granted', 'withdrawn']);
export const artisanConsentWire = z.object({
  purpose: consentPurpose,
  decision: consentDecision,
  noticeVersion: z.int(),
  consentSeq: z.int(),
  decidedAt: instant,
});
/**
 * An artisan's decision as staff enter it (DM-01 §08): on paper (with where its scan is), by
 * WhatsApp, or told to staff who enter it here. A person's own channels are not staff's to claim.
 */
export const artisanConsentEntry = z.strictObject({
  artisan: artisanRefWire,
  purpose: consentPurpose,
  decision: consentDecision,
  locale: z.enum(['en-IN', 'hi-IN']),
  channel: z.enum(['field_paper', 'whatsapp', 'admin_console']),
  evidenceRef: z.string().trim().min(1).optional(),
  reasonCode: reasonCode.optional(),
  occurredAt: instant.optional(),
});
export const consentStateWire = z.object({
  decision: consentDecision,
  noticeVersion: z.int(),
  consentSeq: z.int(),
});

export const artisanStatusChange = z.strictObject({
  artisan: artisanRefWire,
  status,
  reasonCode: reasonCode.nullable(),
});
export const artisanProfileChange = z.strictObject({
  artisan: artisanRefWire,
  displayName: publicText,
  village: publicText,
  story: publicText,
});

export const payoutRateLookup = z.strictObject({ artisan: artisanRefWire, craft: craftRefWire });
export const payoutTermsWire = z.strictObject({
  artisan: artisanRefWire,
  craft: craftRefWire,
  rateId: uuidV7,
  rate: paise,
  traderBenchmark: paise.nullable(),
  agreementId: uuidV7.nullable(),
  effectiveFrom: z.iso.date(),
  effectiveTo: z.iso.date().nullable(),
  reasonCode: reasonCode.nullable(),
});
export const payoutRateWire = payoutTermsWire.extend({
  sequence: z.int(),
  changeKind: z.enum(['initial', 'increase', 'decrease', 'correction']),
  approvedBy: z.string().nullable(),
});
export const payoutRateEntry = z.strictObject({
  terms: payoutTermsWire,
  approvalId: uuidV7.optional(),
});
export const payoutDecreaseRequest = z.strictObject({
  terms: payoutTermsWire,
  justification: z.string().trim().min(10).max(500),
});
export const approvalTicket = z.object({ requestId: uuidV7, expiresAt: instant });
