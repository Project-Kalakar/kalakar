import type { Caller } from '@kalakar/permissions';
import { contract } from './registry.js';

/** One of `pricing.bands`' classes (DM-18 §08, blueprint §16): a range of multipliers on a basis. */
export interface PriceBand {
  readonly class: string;
  readonly basis: 'artisan_payout' | 'unit_cost' | 'blended_component_cost';
  /** Basis points: 20,000 is twice the basis. */
  readonly minBp: number;
  readonly maxBp: number;
}

export interface PricingBandsView {
  /** `019…`, the version's own ID, which a piece pins. */
  readonly ruleVersionId: string;
  readonly versionNo: number;
  readonly since: Date;
  readonly bands: readonly PriceBand[];
  /** Below it a piece is never listed alone (blueprint §16): whole rupees, in paise. */
  readonly floorMinor: bigint;
  /** `craft_…` to a class. Empty at version 1: no craft can be priced by the engine yet. */
  readonly craftBand: Readonly<Record<string, string>>;
}

/** A map one founder wrote, waiting for the other (as the hub's standards, decision 0081). */
export interface PricingBandsDraft {
  readonly draft: string;
  readonly versionNo: number;
  readonly craftBand: Readonly<Record<string, string>>;
  readonly writtenBy: string;
  readonly writtenAt: Date;
}

/** What the engine allows for one piece's price: never a price, which a person chooses. */
export interface PriceQuote {
  readonly ruleVersionId: string;
  readonly versionNo: number;
  readonly class: string;
  /** The band's range on the maker's payout, inside it to the whole rupee. */
  readonly minMinor: bigint;
  readonly maxMinor: bigint;
  readonly floorMinor: bigint;
  /** Even the top of the band is under the floor: to be bundled, never listed alone. */
  readonly belowFloor: boolean;
}

/** ENG-03, the pricing engine (DM-18 §08; task 2.42, decision 0087). */
export interface PricingVersion {
  readonly ruleVersionId: string;
  readonly versionNo: number;
  readonly status: 'draft' | 'active' | 'superseded';
  readonly since: Date | null;
  readonly until: Date | null;
  readonly writtenAt: Date;
  readonly writtenBy: string;
  readonly bands: readonly PriceBand[];
  readonly floorMinor: bigint;
  readonly craftBand: Readonly<Record<string, string>>;
  readonly subjectRef: string | null;
  readonly currentBase: boolean;
}

export interface PricingContract {
  /** A page in descending version order, or the specific version named by an approval. */
  readonly versions: (
    caller: Caller,
    input: { readonly before?: number | undefined; readonly version?: number | undefined },
  ) => Promise<{
    readonly items: readonly PricingVersion[];
    readonly next: number | null;
    readonly sampleReadOnly: boolean;
  }>;
  readonly bands: (caller: Caller) => Promise<{
    readonly inForce: PricingBandsView | null;
    readonly drafts: readonly PricingBandsDraft[];
  }>;
  readonly quote: (
    caller: Caller,
    input: { readonly craft: string; readonly payoutMinor: bigint },
  ) => Promise<PriceQuote>;
  /** One founder writes the crafts' classes and asks for them to be approved. */
  readonly writeBands: (
    caller: Caller,
    input: {
      readonly draft: string;
      /** The version displayed by the console when editing started. */
      readonly basedOn?: string;
      readonly craftBand: Readonly<Record<string, string>>;
      readonly justification: string;
    },
  ) => Promise<{ readonly requestId: string; readonly expiresAt: Date }>;
  /** The one who wrote it puts it in force, once the other has approved exactly that map. */
  readonly activateBands: (
    caller: Caller,
    input: { readonly draft: string; readonly approvalId: string },
  ) => Promise<void>;
}

export const PRICING_DESK = contract<PricingContract>('engine.pricing');
