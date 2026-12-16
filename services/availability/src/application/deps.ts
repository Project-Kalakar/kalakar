import type { PieceTravelContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';

export const SERVICE = 'SVC-08';
export const DATABASE = 'kalakar_availability';
export const FORM = formOf(DATABASE);
/** D-29: a cart hold's ceiling. Never extended; a buyer still browsing reserves again. */
export const HOLD_MS = 15 * 60_000;
export const STALENESS_SET = 'availability.village_staleness';
export const HOLD_SWEEPER = 'system:availability.hold_sweeper';
export const STALENESS_SWEEPER = 'system:availability.staleness_sweeper';
export const MIRROR = 'system:availability.piece_mirror';

export interface AvailabilityDeps {
  readonly pool: Pool;
  /** SVC-03's own read of a piece: its maker, posture and place, which `PieceListed` does not carry. */
  readonly pieces: () => Pick<PieceTravelContract, 'pieces'>;
  readonly production: boolean;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export const nowOf = (deps: AvailabilityDeps): Date => deps.now?.() ?? new Date();
