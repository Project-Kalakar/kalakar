import type { Caller } from '@kalakar/permissions';
import type { PieceLocation, PieceState } from './piece.js';
import { contract } from './registry.js';

/**
 * DM-08 §15 item 3: no `CAL.` code is written yet; operations writes them. As for every other
 * namespace (decisions 0058, 0061, 0063), real accounts get none and test accounts a labelled
 * synthetic one.
 */
export const CLOSURE_REASON_CODES: readonly string[] = [];
export const SYNTHETIC_CLOSURE_CODES = ['CAL.SYNTHETIC_CLOSURE'] as const;

/** One of the aggregator's carriers (DM-08 T-08.01): reference the service reads and cannot write. */
export interface CourierView {
  readonly code: string;
  readonly name: string;
  readonly active: boolean;
  readonly ground: boolean;
}

/** A period a cluster cannot despatch in (T-08.02). Days are India calendar days, `YYYY-MM-DD`. */
export interface ClosureView {
  readonly closure: string;
  readonly clusterId: string;
  readonly closedFrom: string;
  /** The day it opens again: the window does not include it. */
  readonly closedTo: string;
  readonly reasonCode: string;
  readonly note: string;
  readonly recordedBy: string;
  readonly recordedAt: Date;
}

export interface DepartureView {
  readonly departure: string;
  readonly clusterId: string;
  readonly date: string;
  readonly status: 'planned' | 'suppressed' | 'used';
  readonly reasonCode: string | null;
}

export interface ClusterCalendar {
  readonly closures: readonly ClosureView[];
  /** From today on, in order. */
  readonly departures: readonly DepartureView[];
}

export interface ClosureWindow {
  readonly closedFrom: string;
  readonly closedTo: string;
}

/** DM-08 T-08.04's eleven states: the order a batch moves through, `disputed` beside reconciling. */
export const BATCH_STATES = [
  'draft',
  'open',
  'sealed',
  'dispatched',
  'in_transit',
  'arrived',
  'reconciling',
  'disputed',
  'reconciled',
  'closed',
  'cancelled',
] as const;
export type BatchState = (typeof BATCH_STATES)[number];
/** D-27: ground only. */
export const TRANSPORT_MODES = [
  'bus_parcel',
  'shared_tempo',
  'dedicated_tempo',
  'rail_parcel',
] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];
export type LineKind = 'sold_piece' | 'new_stock' | 'return_to_maker';
/** What a hub assistant found against a line; an unexpected piece has no line (DM-08 §05). */
export const LINE_PROBLEMS = ['missing', 'damaged', 'misidentified'] as const;
export type LineProblem = (typeof LINE_PROBLEMS)[number];
export type ArrivalOutcome = 'matched' | LineProblem;
export const FREIGHT_KINDS = [
  'line_haul',
  'porterage',
  'local_cartage',
  'packing_material',
  'other',
] as const;
export type FreightKind = (typeof FREIGHT_KINDS)[number];

/**
 * DM-08 §15 item 3: no `BATCH.` or `DISC.` code is written. DM-08 asks that hub assistants write the
 * `DISC.` ones, beside DM-09's `QC.` codes. Until then, as for `CAL.`, real accounts get none and
 * test accounts a labelled synthetic one each (decision 0073).
 */
export const BATCH_REASON_CODES: readonly string[] = [];
export const SYNTHETIC_BATCH_CODES = ['BATCH.SYNTHETIC_REASON'] as const;
export const DISCREPANCY_REASON_CODES: readonly string[] = [];
export const SYNTHETIC_DISCREPANCY_CODES = ['DISC.SYNTHETIC_REASON'] as const;

export interface BatchView {
  /** `batch_…` */
  readonly batch: string;
  readonly clusterId: string;
  readonly departure: string;
  readonly departureDate: string;
  readonly state: BatchState;
  readonly reasonCode: string | null;
  readonly transportMode: TransportMode;
  readonly carrierNote: string;
  readonly lineCount: number;
  readonly openDiscrepancies: number;
  /** Paise: what moving the batch cost, as far as it is recorded. */
  readonly freightMinor: string;
  readonly sealedAt: Date | null;
  readonly dispatchedAt: Date | null;
  readonly arrivedAt: Date | null;
  readonly reconciledAt: Date | null;
  readonly closedAt: Date | null;
}

/** One object on the manifest: what was handed over, and later what turned up. */
export interface ManifestLineView {
  readonly line: string;
  readonly piece: string;
  readonly artisan: string;
  readonly kind: LineKind;
  readonly weightG: number;
  readonly receiptRef: string;
  readonly addedAt: Date;
  readonly outcome: ArrivalOutcome | null;
  readonly checkedAt: Date | null;
  readonly note: string | null;
  readonly freightMinor: string | null;
  /** While the batch is open: why the piece may no longer travel, or null when it may. */
  readonly stopped: TravelRefusal | null;
}

export interface DiscrepancyView {
  readonly discrepancy: string;
  readonly batch: string;
  readonly line: string | null;
  readonly kind: LineProblem | 'unexpected';
  /** The line's piece, or what was found that no line names. */
  readonly found: string;
  readonly reasonCode: string;
  readonly owner: string;
  readonly dueAt: Date;
  readonly status: 'open' | 'resolved' | 'written_off';
  readonly resolutionReason: string | null;
  readonly resolvedBy: string | null;
  readonly resolvedAt: Date | null;
  readonly lossMinor: string | null;
  readonly raisedAt: Date;
}

export interface FreightView {
  readonly freight: string;
  readonly kind: FreightKind;
  readonly amountMinor: string;
  readonly vendorNote: string;
  readonly documentRef: string;
  readonly recordedBy: string;
  readonly recordedAt: Date;
}

export interface BatchDetail extends BatchView {
  readonly lines: readonly ManifestLineView[];
  readonly discrepancies: readonly DiscrepancyView[];
  readonly freight: readonly FreightView[];
}

/** Why a piece cannot go on a cluster's batch. */
export type TravelRefusal =
  | 'LOGISTICS.UNKNOWN_PIECE'
  | 'LOGISTICS.OTHER_CLUSTER'
  | 'LOGISTICS.NOT_IN_VILLAGE'
  | 'LOGISTICS.STAYS_IN_VILLAGE'
  | 'LOGISTICS.NOT_FOR_TRAVEL'
  | 'LOGISTICS.SOLD_NEEDS_ORDER';

/** A disagreement, with the code and the day by which its owner means to settle it. */
export interface RaisedDiscrepancy {
  readonly discrepancy: string;
  readonly reasonCode: string;
  readonly dueAt: Date;
}

/** DM-08 T-08.11: where the carrier's record of a parcel stands. */
export const CONSIGNMENT_STATUSES = [
  'label_generated',
  'handed_over',
  'in_transit',
  'delivered',
  'returned',
  'lost',
  'cancelled',
] as const;
export type ConsignmentStatus = (typeof CONSIGNMENT_STATUSES)[number];
/**
 * The ends a person confirms, each for a `SHIP.` reason; a courier's word alone is not one. A label
 * cancelled before handover waits for R-0029: DM-08 would have it carry a handover that never was.
 */
export const CONSIGNMENT_ENDINGS = ['returned', 'lost'] as const;
export type ConsignmentEnding = (typeof CONSIGNMENT_ENDINGS)[number];
/** No `SHIP.` code is written (DM-08 §15 item 3): as for the others, test accounts get one. */
export const SHIPMENT_REASON_CODES: readonly string[] = [];
export const SYNTHETIC_SHIPMENT_CODES = ['SHIP.SYNTHETIC_REASON'] as const;

/** Who a parcel belongs to: a buyer's shipment (SVC-09), or a corporate delivery (SVC-14). */
export type ParcelOwner =
  | { readonly kind: 'shipment'; readonly shipment: string }
  | { readonly kind: 'corporate'; readonly delivery: string; readonly order: string };

/** One thing a source said about where something is, at the precision it had (DM-08 §11). */
export interface TrackingLine {
  readonly occurredAt: Date;
  readonly recordedAt: Date;
  readonly source: 'carrier_feed' | 'platform_batch' | 'ops_manual';
  readonly status: string;
  /** A city, a facility, or the cluster it left; null when nothing true can be said. */
  readonly place: string | null;
  readonly carrierStatus: string | null;
  /** It happened before something already recorded. */
  readonly outOfOrder: boolean;
}

export interface ConsignmentView {
  readonly consignment: string;
  readonly owner: ParcelOwner;
  readonly courier: string;
  readonly awb: string;
  readonly destinationPincode: string;
  readonly status: ConsignmentStatus;
  readonly reasonCode: string | null;
  readonly dimensionsMm: {
    readonly length: number;
    readonly width: number;
    readonly height: number;
  };
  readonly actualWeightG: number;
  readonly volumetricWeightG: number;
  readonly chargeableWeightG: number;
  /** Paise. */
  readonly freightMinor: string;
  readonly labelledAt: Date;
  readonly handedOverAt: Date | null;
  readonly timeline: readonly TrackingLine[];
}

/** SVC-11, Batch and Logistics (DM-08): what staff read and do. */
export interface LogisticsContract {
  /**
   * The carrier accepted a parcel and printed its label (T-08.11). The caller makes the ID once. The
   * rate card in force and the latest serviceability sync are pinned; the weights are computed here.
   */
  readonly recordLabel: (
    caller: Caller,
    input: {
      readonly consignment: string;
      readonly owner: ParcelOwner;
      readonly courier: string;
      readonly awb: string;
      readonly destinationPincode: string;
      /** How the address was checked: last night's master, or the carrier asked again just now. */
      readonly checked: 'local_master' | 'live_reconfirm';
      readonly dimensionsMm: {
        readonly length: number;
        readonly width: number;
        readonly height: number;
      };
      readonly weightG: number;
      readonly freightMinor: string;
    },
  ) => Promise<ConsignmentView>;
  /** The parcels with this tracking number: two couriers may use one string. */
  readonly findParcel: (caller: Caller, awb: string) => Promise<readonly ConsignmentView[]>;
  /** The parcels most recently labelled, newest first: every one still moving, and those settled. */
  readonly recentParcels: (caller: Caller) => Promise<readonly ConsignmentView[]>;
  /** A parcel returned or lost, confirmed by a person for a `SHIP.` reason. */
  readonly endConsignment: (
    caller: Caller,
    input: {
      readonly consignment: string;
      readonly ending: ConsignmentEnding;
      readonly reasonCode: string;
    },
  ) => Promise<ConsignmentView>;
  /** The village leg of a batch: when it left its cluster and when it reached the hub. */
  readonly batchTimeline: (caller: Caller, batch: string) => Promise<readonly TrackingLine[]>;
  /** A cluster's batches, the latest departure first; every cluster's when none is named. */
  readonly batches: (caller: Caller, clusterId: string | null) => Promise<readonly BatchView[]>;
  readonly viewBatch: (caller: Caller, batch: string) => Promise<BatchDetail>;
  /** The pieces of a batch's cluster that could go on it now. */
  readonly travelCandidates: (caller: Caller, batch: string) => Promise<readonly TravelPiece[]>;
  readonly batchCodes: (caller: Caller) => Promise<{
    readonly batch: readonly string[];
    readonly discrepancy: readonly string[];
    readonly shipment: readonly string[];
    readonly synthetic: boolean;
  }>;
  /** Takes a planned departure for a batch, in draft. The caller makes the ID once. */
  readonly createBatch: (
    caller: Caller,
    input: {
      readonly batchId: string;
      readonly departure: string;
      readonly transportMode: TransportMode;
      readonly carrierNote: string;
    },
  ) => Promise<BatchView>;
  /** draft → open: it takes pieces. */
  readonly openBatch: (caller: Caller, batch: string) => Promise<BatchView>;
  /** draft or open → cancelled, for a `BATCH.` reason. Its departure stays spent (R-0028). */
  readonly abandonBatch: (
    caller: Caller,
    input: { readonly batch: string; readonly reasonCode: string },
  ) => Promise<BatchView>;
  /** A piece handed over in the village, against its signed paper receipt. */
  readonly addLine: (
    caller: Caller,
    input: {
      readonly batch: string;
      readonly line: string;
      readonly piece: string;
      readonly weightG: number;
      readonly receiptRef: string;
    },
  ) => Promise<BatchDetail>;
  readonly removeLine: (
    caller: Caller,
    input: { readonly batch: string; readonly line: string },
  ) => Promise<BatchDetail>;
  /** open → sealed: the manifest is frozen. Refused while a piece on it may not travel. */
  readonly sealBatch: (caller: Caller, batch: string) => Promise<BatchView>;
  /**
   * sealed → dispatched, timed by the phone that saw it leave (DM-00 §07): its own time, and what its
   * clock read when it was sent, so the server can measure how far out it was.
   */
  readonly dispatchBatch: (
    caller: Caller,
    input: {
      readonly batch: string;
      readonly device: { readonly occurredAt: Date; readonly clockAt: Date };
    },
  ) => Promise<BatchView>;
  /** dispatched → in transit: the carrier confirmed it is moving. */
  readonly confirmTransit: (caller: Caller, batch: string) => Promise<BatchView>;
  /** → arrived, at the hub's door. A batch nobody confirmed in transit passes through it. */
  readonly recordArrival: (caller: Caller, batch: string) => Promise<BatchView>;
  /** One line checked against the object in hand, once. The first check starts the reconciliation. */
  readonly checkLine: (
    caller: Caller,
    input: { readonly batch: string; readonly line: string } & (
      | { readonly outcome: 'matched' }
      | ({ readonly outcome: LineProblem; readonly note: string } & RaisedDiscrepancy)
    ),
  ) => Promise<BatchDetail>;
  /** Something arrived that no line names. */
  readonly recordUnexpected: (
    caller: Caller,
    input: RaisedDiscrepancy & { readonly batch: string; readonly found: string },
  ) => Promise<BatchDetail>;
  /** Settles a discrepancy; never the person who raised it. A write-off names the loss in paise. */
  readonly settleDiscrepancy: (
    caller: Caller,
    input: {
      readonly discrepancy: string;
      readonly reasonCode: string;
      readonly lossMinor: string | null;
    },
  ) => Promise<BatchDetail>;
  /** Every open discrepancy a person may see, the soonest due first. */
  readonly openDiscrepancies: (caller: Caller) => Promise<readonly DiscrepancyView[]>;
  /** reconciling → reconciled: every line checked and nothing open. */
  readonly completeReconciliation: (caller: Caller, batch: string) => Promise<BatchView>;
  readonly recordFreight: (
    caller: Caller,
    input: {
      readonly batch: string;
      readonly freight: string;
      readonly kind: FreightKind;
      readonly amountMinor: string;
      readonly vendorNote: string;
      readonly documentRef: string;
    },
  ) => Promise<BatchDetail>;
  readonly removeFreight: (
    caller: Caller,
    input: { readonly batch: string; readonly freight: string },
  ) => Promise<BatchDetail>;
  /**
   * reconciled → closed: the freight is spread over the lines by weight, to the last paisa. A batch
   * with no freight recorded closes only when the person says it cost nothing.
   */
  readonly closeBatch: (
    caller: Caller,
    input: {
      readonly batch: string;
      readonly reasonCode: string;
      readonly costNothing: boolean;
    },
  ) => Promise<BatchDetail>;
  readonly couriers: (caller: Caller) => Promise<readonly CourierView[]>;
  readonly calendar: (caller: Caller, clusterId: string) => Promise<ClusterCalendar>;
  /** Closes a cluster for some days and takes its planned departures in them away. */
  readonly recordClosure: (
    caller: Caller,
    input: ClosureWindow & {
      readonly closure: string;
      readonly clusterId: string;
      readonly reasonCode: string;
      readonly note: string;
    },
  ) => Promise<ClosureView>;
  /** A closure widened or narrowed: departures come and go with it, from today on. */
  readonly changeClosure: (
    caller: Caller,
    input: ClosureWindow & { readonly closure: string },
  ) => Promise<ClosureView>;
  /** A closure entered by mistake, or called off: its departures are planned again. */
  readonly removeClosure: (caller: Caller, closure: string) => Promise<void>;
  readonly closureCodes: (
    caller: Caller,
  ) => Promise<{ readonly reasons: readonly string[]; readonly synthetic: boolean }>;
}

export const LOGISTICS_DESK = contract<LogisticsContract>('logistics.desk');

/** Each cluster's batch weekday, which SVC-02 owns (DM-05 §04), for the calendar of dates. */
export interface ClusterRhythmContract {
  readonly clusters: () => Promise<
    readonly {
      readonly id: string;
      readonly name: string;
      /** ISO weekday, Monday = 1. */
      readonly batchWeekday: number;
      readonly active: boolean;
    }[]
  >;
}

export const CLUSTER_RHYTHM = contract<ClusterRhythmContract>('artisan.clusterRhythm');

/** One line of a batch, for the hub's intake: which piece it names, and whether the batch is here. */
export interface ManifestContract {
  readonly line: (
    batch: string,
    line: string,
  ) => Promise<{
    readonly piece: string;
    readonly batchState: BatchState;
    readonly outcome: ArrivalOutcome | null;
  } | null>;
}

export const MANIFEST = contract<ManifestContract>('logistics.manifest');

/** What a batch, or the hub, needs to know of a piece, which SVC-03 owns (DM-06). */
export interface TravelPiece {
  readonly piece: string;
  readonly artisan: string;
  /** `craft_…` */
  readonly craft: string;
  readonly clusterId: string;
  readonly state: PieceState;
  readonly location: PieceLocation;
  readonly stockPosture: 'hub_held' | 'village_held' | 'made_to_order';
  readonly weightG: number | null;
  /** What its tag and its card carry; null until Provenance has minted it. */
  readonly verificationRef: string | null;
  readonly isSynthetic: boolean;
}

/** Asked by SVC-11 and SVC-12, each after it has checked what its own caller may do. */
export interface PieceTravelContract {
  /** The pieces of these IDs, in any state; one nobody holds is left out. */
  readonly pieces: (pieces: readonly string[]) => Promise<readonly TravelPiece[]>;
  /** A cluster's pieces still with their makers, the oldest first. */
  readonly inVillage: (
    clusterId: string,
    view: { readonly synthetic: boolean },
  ) => Promise<readonly TravelPiece[]>;
}

export const PIECE_TRAVEL = contract<PieceTravelContract>('piece.travel');
