import type { Caller } from '@kalakar/permissions';
import type { ConsentState, Subject } from './vault.js';

export const LOCALES = ['en-IN', 'hi-IN'] as const;
export type Locale = (typeof LOCALES)[number];
export type Channel = 'web' | 'lite_web' | 'admin_console' | 'field_paper' | 'whatsapp' | 'api';

export interface ConsentInput {
  readonly subject: Subject;
  readonly purpose: string;
  readonly decision: 'granted' | 'withdrawn';
  /** The language the person was shown. */
  readonly locale: Locale;
  readonly channel: Channel;
  /** A scan of the paper, a call reference. Required for consent given on paper. */
  readonly evidenceRef?: string;
  readonly reasonCode?: string;
  /** When the person decided: paper from a village arrives days later. */
  readonly occurredAt?: Date;
}

export type RequestType = 'access_export' | 'correction' | 'erasure';
export type RequestState =
  | 'received'
  | 'scope_assessed'
  | 'awaiting_approval'
  | 'executing'
  | 'completed'
  | 'rejected'
  | 'withdrawn'
  | 'failed';

export interface ScopeLine {
  readonly retentionClass: string;
  readonly disposition: 'shred_now' | 'shred_deferred' | 'retain' | 'not_applicable';
  readonly tokenCount: number;
  readonly basis: string | null;
  readonly shredNotBefore: string | null;
  readonly executedAt: Date | null;
}

export interface RightsRequest {
  /** `dsar_…`, read aloud to the person. */
  readonly requestRef: string;
  readonly subject: Subject;
  readonly type: RequestType;
  readonly state: RequestState;
  readonly requestedBy: string;
  readonly approvedBy: string | null;
  readonly receivedAt: Date;
  readonly dueAt: Date;
  readonly scope: readonly ScopeLine[];
}

export interface LodgeInput {
  readonly subject: Subject;
  readonly type: RequestType;
  readonly receivedAt: Date;
  readonly dueAt: Date;
}

export interface Lodged {
  readonly requestRef: string;
  /**
   * Other people in the vault who share a contact point with this one, by role and ID: a maker who
   * is also a buyer is two principals, and a right is asserted by a person (DM-01 §03). Each needs a
   * request of its own.
   */
  readonly alsoHeldAs: readonly Subject[];
}

export interface NoticeInput {
  readonly purpose: string;
  readonly version: number;
  readonly locale: Locale;
  /** The lawyer's words. */
  readonly text: string;
}

/**
 * What staff and people themselves do with consents and rights, each guarded by its permission
 * (DM-01 §14). The admin console's privacy screens are built on this.
 */
export interface PrivacyDesk {
  readonly draftNotice: (caller: Caller, input: NoticeInput) => Promise<void>;
  readonly publishNotice: (
    caller: Caller,
    input: { readonly purpose: string; readonly version: number; readonly effectiveFrom: Date },
  ) => Promise<void>;
  /** A person's own decision. */
  readonly recordOwnConsent: (caller: Caller, input: ConsentInput) => Promise<ConsentState>;
  /** An artisan's decision, entered by staff. */
  readonly recordArtisanConsent: (caller: Caller, input: ConsentInput) => Promise<ConsentState>;
  readonly lodge: (caller: Caller, input: LodgeInput) => Promise<Lodged>;
  readonly openRequests: (caller: Caller) => Promise<readonly RightsRequest[]>;
  readonly assessScope: (caller: Caller, requestRef: string) => Promise<RightsRequest>;
  readonly approve: (caller: Caller, requestRef: string) => Promise<void>;
  readonly execute: (caller: Caller, requestRef: string) => Promise<RightsRequest>;
  readonly complete: (caller: Caller, requestRef: string) => Promise<void>;
  readonly close: (
    caller: Caller,
    input: {
      readonly requestRef: string;
      readonly outcome: 'rejected' | 'withdrawn' | 'failed';
      readonly reasonCode: string;
    },
  ) => Promise<void>;
}
