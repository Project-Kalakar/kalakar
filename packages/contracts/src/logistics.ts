import type { Caller } from '@kalakar/permissions';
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

/** SVC-11, Batch and Logistics (DM-08): what staff read and do. */
export interface LogisticsContract {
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
      /** ISO weekday, Monday = 1. */
      readonly batchWeekday: number;
      readonly active: boolean;
    }[]
  >;
}

export const CLUSTER_RHYTHM = contract<ClusterRhythmContract>('artisan.clusterRhythm');
