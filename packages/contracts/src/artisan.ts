import type { Money } from '@kalakar/money';
import type { Caller } from '@kalakar/permissions';
import type { ConsentInput, ConsentState, Personal } from '@kalakar/privacy';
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

export interface ArtisanContract {
  readonly listClusters: (caller: Caller) => Promise<readonly Cluster[]>;
  /** F-05 reads this before accepting a submission. F-04 does not depend on it. */
  readonly selfRegistrationOpen: () => Promise<boolean>;
  readonly captureFieldApplicant: (caller: Caller, input: FieldApplicant) => Promise<Applicant>;
  readonly listApplicants: (caller: Caller, clusterId: string) => Promise<readonly Applicant[]>;
  readonly recordVisit: (
    caller: Caller,
    input: {
      readonly applicantId: string;
      readonly visitedAt: Date;
      readonly workObserved: boolean;
    },
  ) => Promise<void>;
  readonly approveApplicant: (
    caller: Caller,
    input: { readonly applicantId: string; readonly village: string },
  ) => Promise<string>;
  readonly rejectApplicant: (
    caller: Caller,
    input: { readonly applicantId: string; readonly reasonCode: string },
  ) => Promise<void>;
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
}

export type ArtisanStatus = 'active' | 'paused' | 'retired' | 'suspended';

export interface ArtisanPublicProfile {
  readonly displayName: string | null;
  readonly village: string | null;
  readonly story: string | null;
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
