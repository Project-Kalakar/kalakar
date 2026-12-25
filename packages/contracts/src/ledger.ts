import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** DM-03 T-03.05. `releasing` is a transfer somebody has begun and whose outcome is not recorded. */
export const PAYOUT_STATES = [
  'scheduled',
  'approved',
  'releasing',
  'paid',
  'failed',
  'cancelled',
  'held',
] as const;
export type PayoutState = (typeof PAYOUT_STATES)[number];

/** DM-03 §09: why a transfer failed, which says whether trying again can help. */
export const PAYOUT_FAILURES = [
  'bad_beneficiary',
  'rail_declined',
  'rail_unavailable',
  'insufficient_float',
  'compliance_hold',
] as const;
export type PayoutFailure = (typeof PAYOUT_FAILURES)[number];

/** What a maker is owed for one delivered piece, and where paying it stands (DM-03 §06). */
export interface PayoutView {
  /** `po_…` */
  readonly payout: string;
  readonly artisan: string;
  readonly piece: string;
  /** `order_…` */
  readonly order: string;
  readonly amountMinor: bigint;
  readonly state: PayoutState;
  readonly reasonCode: string | null;
  /** India's calendar day, `YYYY-MM-DD`: the seventh after delivery. */
  readonly dueOn: string;
  readonly deliveredAt: Date;
  readonly approvedBy: string | null;
  readonly releasedBy: string | null;
  readonly paidAt: Date | null;
  /** The bank's own reference for the transfer that paid it. */
  readonly bankReference: string | null;
  readonly attempts: number;
}

export interface ArtisanAccountView {
  readonly artisan: string;
  /** Owed for what was delivered and not yet paid. Never negative. */
  readonly owedMinor: bigint;
  readonly advancesMinor: bigint;
  readonly paidMinor: bigint;
  readonly openedAt: Date;
  readonly payouts: readonly PayoutView[];
}

export interface ReserveView {
  readonly balanceMinor: bigint;
  /** What is to be paid in the next fourteen days (DM-03 §07). */
  readonly dueMinor: bigint;
  /** The balance against that, in basis points: 10,000 covers it exactly. Null when nothing is due. */
  readonly coverageBp: number | null;
  readonly movements: readonly {
    readonly movement: string;
    readonly direction: 'fund' | 'release';
    readonly amountMinor: bigint;
    readonly reason: 'settlement_funding' | 'payout_release' | 'correction' | 'opening_balance';
    readonly payout: string | null;
    readonly balanceAfterMinor: bigint;
    readonly at: Date;
  }[];
}

/** One day's proof that the books add up (DM-03 §10). */
export interface TrialBalanceView {
  readonly businessDate: string;
  readonly debitMinor: bigint;
  readonly creditMinor: bigint;
  readonly postings: bigint;
  /** Every posting's hash follows from the one before it and from its own lines. */
  readonly chainVerified: boolean;
  readonly coverageBp: number | null;
  readonly balanced: boolean;
  readonly ranAt: Date;
}

export interface AccountBalanceView {
  readonly code: string;
  readonly name: string;
  readonly type: 'asset' | 'liability' | 'revenue' | 'expense' | 'equity';
  readonly debitMinor: bigint;
  readonly creditMinor: bigint;
}

/** SVC-13, the ledger and what makers are paid (DM-03; tasks 2.26 to 2.32, decision 0083). */
export interface LedgerContract {
  /** Payouts still to be paid or settled, soonest first. */
  readonly openPayouts: (caller: Caller) => Promise<readonly PayoutView[]>;
  /** Full INR balances, including makers with no remaining debt. */
  readonly makerBalances: (caller: Caller) => Promise<
    readonly {
      readonly artisan: string;
      readonly owedMinor: bigint;
      readonly advancesMinor: bigint;
      readonly paidMinor: bigint;
      readonly monthPaidMinor: bigint;
      readonly monthCount: number;
    }[]
  >;
  readonly artisanAccount: (caller: Caller, artisan: string) => Promise<ArtisanAccountView>;
  /** The first of two people: this amount may go to this maker. */
  readonly approvePayout: (caller: Caller, payout: string) => Promise<PayoutView>;
  /** The second: "I am paying this one now", so that nobody else pays it meanwhile. */
  readonly startPayout: (
    caller: Caller,
    input: { readonly payout: string; readonly attempt: string },
  ) => Promise<PayoutView>;
  /** The transfer went out of the bank: its reference closes the payout and the debt. */
  readonly recordPaid: (
    caller: Caller,
    input: { readonly payout: string; readonly attemptNo: number; readonly bankReference: string },
  ) => Promise<PayoutView>;
  readonly recordFailed: (
    caller: Caller,
    input: { readonly payout: string; readonly attemptNo: number; readonly failure: PayoutFailure },
  ) => Promise<PayoutView>;
  readonly reserve: (caller: Caller) => Promise<ReserveView>;
  /** Money a person moved at the bank, between the operating account and the reserve. */
  readonly moveReserve: (
    caller: Caller,
    input: {
      readonly movement: string;
      readonly direction: 'fund' | 'release';
      readonly amountMinor: bigint;
      readonly reason: 'opening_balance' | 'correction';
    },
  ) => Promise<ReserveView>;
  readonly trialBalances: (caller: Caller) => Promise<readonly TrialBalanceView[]>;
  readonly accounts: (caller: Caller) => Promise<readonly AccountBalanceView[]>;
}

export const LEDGER_DESK = contract<LedgerContract>('ledger.desk');

/** What a piece's maker was promised for it, fixed when it was agreed (DM-06 §07). */
export interface PieceTerms {
  readonly piece: string;
  readonly artisan: string;
  readonly payoutMinor: bigint;
  /** SVC-02's rate version, kept with the payout so that it always says what was agreed then. */
  readonly rateVersion: string;
}

/** Asked by SVC-13, which pays what SVC-03 says was agreed and never decides it. */
export interface PieceTermsContract {
  /** A piece with nothing agreed, or that nobody holds, is left out. */
  readonly terms: (pieces: readonly string[]) => Promise<readonly PieceTerms[]>;
}

export const PIECE_TERMS = contract<PieceTermsContract>('piece.terms');

/** Asked by SVC-03 when a piece's payout is agreed. */
export interface MakerRateContract {
  /** The rate in force for this maker's work in this craft on an India day, if there is one. */
  readonly rateOn: (
    artisan: string,
    craft: string,
    day: string,
  ) => Promise<{ readonly rateVersion: string; readonly rateMinor: bigint } | null>;
}

export const MAKER_RATE = contract<MakerRateContract>('artisan.makerRate');

/** One piece's payout as ENG-05 follows it (DM-18 §10): where its saga is and when it is due. */
export interface PayoutSagaView {
  /** The saga's display ID, `saga_…`. */
  readonly saga: string;
  readonly order: string;
  readonly piece: string;
  readonly status: 'running' | 'awaiting' | 'compensating';
  /** A step of DM-18's `artisan_payout`: `schedule_payout`, `await_transfer_outcome`, … */
  readonly step: string;
  /** The seven-day promise: the due day at the release time of `payout.timing`. */
  readonly dueAt: Date;
  /** Past its due time and not paid. */
  readonly overdue: boolean;
  /** Why it is compensating, in ENG-05's namespace. */
  readonly reason: string | null;
  /** Exceptions a person has still to resolve. */
  readonly openExceptions: number;
}

/** ENG-05, the payout engine (tasks 2.43, 2.44). */
export interface PayoutEngineContract {
  /** Every open payout due within 48 hours from now, the overdue included, soonest first. */
  readonly dueSoon: (caller: Caller) => Promise<readonly PayoutSagaView[]>;
}

export const PAYOUT_ENGINE = contract<PayoutEngineContract>('engine.payout');
