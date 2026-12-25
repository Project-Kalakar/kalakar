import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** DM-09 T-09.02: what a shelf is for. */
export const BIN_ZONES = [
  'intake',
  'qc',
  'ready',
  'packing',
  'dispatch',
  'quarantine',
  'supply',
] as const;
export type BinZone = (typeof BIN_ZONES)[number];
export const BIN_KINDS = ['shelf', 'pallet', 'cage', 'cabinet'] as const;
export type BinKind = (typeof BIN_KINDS)[number];
/** What a receiving assistant sees while unwrapping. It is never the quality verdict (DM-09 §03). */
export const ARRIVAL_CONDITIONS = ['sound', 'damaged', 'wrong_item'] as const;
export type ArrivalCondition = (typeof ARRIVAL_CONDITIONS)[number];
export const FRAGILITIES = ['robust', 'moderate', 'fragile', 'very_fragile'] as const;
export type Fragility = (typeof FRAGILITIES)[number];
export const HUB_EXCEPTION_KINDS = [
  'intake_mismatch',
  'qc_major_failure',
  'stock_shortfall',
  'lot_expiring',
  'clock_skew',
  'damage_on_arrival',
  'unscannable_tag',
] as const;
export type HubExceptionKind = (typeof HUB_EXCEPTION_KINDS)[number];

/**
 * Why an exception was settled. No `HUB.` code is written (DM-09 §15 item 2), so real accounts have
 * none and test accounts a labelled synthetic one. Why one was raised only restates its kind
 * (`HUB.QC_MAJOR_FAILURE`), which DM-09 names already (decision 0075).
 */
export const HUB_RESOLUTION_CODES: readonly string[] = [];
export const SYNTHETIC_HUB_CODES = ['HUB.SYNTHETIC_REASON'] as const;

export interface HubView {
  readonly hub: string;
  readonly code: string;
  readonly name: string;
  readonly city: string;
  readonly pincode: string;
  readonly active: boolean;
}

export interface BinView {
  readonly bin: string;
  readonly hub: string;
  /** Read off a label, said across a room: `IN-01-01`. */
  readonly code: string;
  readonly zone: BinZone;
  readonly kind: BinKind;
  readonly capacity: number;
  readonly active: boolean;
  /** How many pieces are on it now. */
  readonly holds: number;
}

/** One walk of a checklist, as it stood when the piece was inspected. */
export interface ChecklistItem {
  /** `pigment_bleed` */
  readonly item: string;
  readonly label: string;
}
/** What can be found wrong. Its weight belongs to the code, never to the day (DM-09 §04). */
export interface FindingCode {
  /** `QC.PIGMENT_BLEED` */
  readonly code: string;
  readonly severity: 'minor' | 'major';
  readonly label: string;
  /** It can be found in any craft; otherwise in this checklist's only. */
  readonly everyCraft: boolean;
}
export interface ChecklistBody {
  readonly items: readonly ChecklistItem[];
  readonly findings: readonly FindingCode[];
}
/** How a fragility class is packed (DM-09 §07: layers, corner blocks and void fill). */
export type PackingSpecBody = Readonly<
  Record<
    Fragility,
    { readonly layers: number; readonly cornerBlocks: boolean; readonly voidFill: boolean }
  >
>;

export interface StandardView<Body> {
  readonly version: string;
  readonly versionNo: number;
  readonly body: Body;
  readonly since: Date;
}
/** A standard one founder wrote, waiting for the other (as hold.rules, decision 0056). */
export interface StandardDraft {
  /** Exact subject used to ask Identity for this version and text. */
  readonly subjectRef: string;
  readonly draft: string;
  readonly kind: 'checklist' | 'packing_spec';
  /** `craft_…`, for a checklist. */
  readonly craft: string | null;
  readonly versionNo: number;
  readonly body: ChecklistBody | PackingSpecBody;
  readonly writtenBy: string;
  readonly writtenAt: Date;
}

export interface QcAttemptView {
  readonly attempt: string;
  /** `qc_…` */
  readonly ref: string;
  readonly attemptNo: number;
  readonly verdict: 'passed' | 'failed_minor' | 'failed_major';
  readonly reasonCode: string;
  readonly itemsChecked: number;
  readonly checklistVersion: string;
  readonly inspector: string;
  readonly photo: string | null;
  readonly inspectedAt: Date;
  readonly findings: readonly {
    readonly item: string;
    readonly code: string;
    readonly severity: 'minor' | 'major';
    readonly label: string;
    readonly note: string | null;
  }[];
}

/** A piece as the hub holds it: what it did here, and never what it is worth or whose it is. */
export interface HubPieceView {
  readonly piece: string;
  readonly hub: string;
  readonly bin: { readonly bin: string; readonly code: string; readonly zone: BinZone };
  readonly arrivalKind: 'cluster_batch' | 'direct_drop' | 'courier_return' | 'corporate_component';
  readonly batch: string | null;
  readonly condition: ArrivalCondition;
  readonly conditionNote: string | null;
  readonly receivedBy: string;
  readonly receivedAt: Date;
  readonly attempts: readonly QcAttemptView[];
  readonly packed: {
    readonly fragility: Fragility;
    readonly specVersion: string;
    readonly grossWeightG: number;
    readonly dimensionsMm: {
      readonly length: number;
      readonly width: number;
      readonly height: number;
    };
    readonly packedBy: string;
    readonly packedAt: Date;
  } | null;
  readonly dispatched: {
    readonly courier: string | null;
    readonly awb: string | null;
    readonly handedOverTo: string;
    readonly dispatchedBy: string;
    readonly dispatchedAt: Date;
  } | null;
  /** What can be done with it next. */
  readonly next: 'inspect' | 'rework' | 'pack' | 'dispatch' | 'settled';
}

export interface HubExceptionView {
  readonly exception: string;
  readonly hub: string;
  readonly kind: HubExceptionKind;
  readonly subject: string;
  readonly reasonCode: string;
  readonly detail: string;
  readonly owner: string;
  readonly dueAt: Date;
  readonly status: 'open' | 'in_progress' | 'resolved' | 'escalated';
  readonly resolutionReason: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly raisedAt: Date;
}

interface DeviceTime {
  readonly occurredAt: Date;
  readonly clockAt: Date;
}

/** SVC-12, Hub Operations (DM-09): what staff read and do at the hub. */
export interface HubContract {
  readonly hubs: (caller: Caller) => Promise<readonly HubView[]>;
  readonly bins: (caller: Caller, hub: string) => Promise<readonly BinView[]>;
  /** A shelf, pallet, cage or cabinet. The caller makes the ID once. */
  readonly addBin: (
    caller: Caller,
    input: {
      readonly bin: string;
      readonly hub: string;
      readonly code: string;
      readonly zone: BinZone;
      readonly kind: BinKind;
      readonly capacity: number;
    },
  ) => Promise<BinView>;
  /** A bin taken out of use, only once it is empty. */
  readonly retireBin: (caller: Caller, bin: string) => Promise<BinView>;

  /** The checklist in force for a craft, or null: until there is one, nothing of it is inspected. */
  readonly checklist: (
    caller: Caller,
    craft: string,
  ) => Promise<StandardView<ChecklistBody> | null>;
  readonly packingSpec: (caller: Caller) => Promise<StandardView<PackingSpecBody> | null>;
  readonly standardDrafts: (caller: Caller) => Promise<readonly StandardDraft[]>;
  /** One founder writes a standard and asks for it to be approved. */
  readonly writeStandard: (
    caller: Caller,
    input: { readonly draft: string; readonly justification: string } & (
      | { readonly kind: 'checklist'; readonly craft: string; readonly body: ChecklistBody }
      | { readonly kind: 'packing_spec'; readonly body: PackingSpecBody }
    ),
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  /** The one who wrote it puts it in force, once the other has approved exactly that text. */
  readonly activateStandard: (
    caller: Caller,
    input: { readonly draft: string; readonly approvalId: string },
  ) => Promise<void>;

  /** A piece handed over at the goods-in bench, once in its life (DM-09 §03). */
  readonly receive: (
    caller: Caller,
    input: {
      readonly intake: string;
      readonly hub: string;
      readonly piece: string;
      readonly bin: string;
      readonly arrival:
        | { readonly kind: 'cluster_batch'; readonly batch: string; readonly line: string }
        | { readonly kind: 'direct_drop' | 'courier_return' };
      readonly condition: ArrivalCondition;
      readonly conditionNote: string | null;
      /** The tag was read, or put on. */
      readonly tagged: boolean;
      readonly device: DeviceTime;
    },
  ) => Promise<HubPieceView>;
  readonly viewPiece: (caller: Caller, piece: string) => Promise<HubPieceView>;
  /** What is in the hub and not yet dispatched, the longest here first. */
  readonly floor: (caller: Caller, hub: string) => Promise<readonly HubPieceView[]>;
  /** Which pieces of these batches the hub has booked in, whatever became of them since. */
  readonly bookedFrom: (
    caller: Caller,
    batches: readonly string[],
  ) => Promise<readonly { readonly batch: string; readonly piece: string }[]>;
  readonly moveToBin: (
    caller: Caller,
    input: { readonly piece: string; readonly bin: string },
  ) => Promise<HubPieceView>;
  /**
   * One finished inspection against the checklist in force. The verdict follows from what was found
   * and is not asked for: nothing found passes, anything major fails, the rest goes to rework.
   */
  readonly inspect: (
    caller: Caller,
    input: {
      readonly attempt: string;
      readonly piece: string;
      readonly itemsChecked: readonly string[];
      readonly findings: readonly {
        readonly item: string;
        readonly code: string;
        readonly note: string | null;
      }[];
      /** `asset_…`, required for a major failure. */
      readonly photo: string | null;
    },
  ) => Promise<HubPieceView>;
  readonly pack: (
    caller: Caller,
    input: {
      readonly packing: string;
      readonly piece: string;
      readonly fragility: Fragility;
      readonly grossWeightG: number;
      readonly dimensionsMm: {
        readonly length: number;
        readonly width: number;
        readonly height: number;
      };
    },
  ) => Promise<HubPieceView>;
  /**
   * The card that goes in the parcel, as a PDF (task 2.13): the maker's consented words, the craft's
   * and how to care for it. `missing` says what it had to leave out.
   */
  readonly storyCard: (
    caller: Caller,
    piece: string,
  ) => Promise<{
    readonly pdf: Uint8Array;
    readonly reference: string;
    readonly missing: readonly ('title' | 'maker' | 'craft' | 'care' | 'certificate_address')[];
  }>;
  /** Handed to a courier, against the parcel Logistics holds; or to somebody who collects it. */
  readonly dispatch: (
    caller: Caller,
    input: {
      readonly dispatch: string;
      readonly piece: string;
      readonly parcel: { readonly courier: string; readonly awb: string } | null;
      readonly handedOverTo: string;
    },
  ) => Promise<HubPieceView>;

  /** Everything in a hub that needs somebody, the soonest due first. */
  readonly exceptions: (caller: Caller, hub: string) => Promise<readonly HubExceptionView[]>;
  readonly raiseException: (
    caller: Caller,
    input: {
      readonly exception: string;
      readonly hub: string;
      readonly kind: 'unscannable_tag' | 'intake_mismatch';
      readonly subject: string;
      readonly detail: string;
      readonly dueAt: Date;
    },
  ) => Promise<HubExceptionView>;
  readonly progressException: (
    caller: Caller,
    input: { readonly exception: string; readonly to: 'in_progress' | 'escalated' },
  ) => Promise<HubExceptionView>;
  /** Settled for a `HUB.` reason, never by the one who owns it. */
  readonly resolveException: (
    caller: Caller,
    input: { readonly exception: string; readonly reasonCode: string },
  ) => Promise<HubExceptionView>;
  readonly hubCodes: (
    caller: Caller,
  ) => Promise<{ readonly resolutions: readonly string[]; readonly synthetic: boolean }>;
}

export const HUB_DESK = contract<HubContract>('hub.desk');
