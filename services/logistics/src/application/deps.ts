import type { ClusterRhythmContract, PieceTravelContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';

export const SERVICE = 'SVC-11';
export const DATABASE = 'kalakar_logistics';
export const FORM = formOf(DATABASE);

export interface LogisticsDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  readonly clusters: () => ClusterRhythmContract;
  readonly paidOrder?: (piece: string, synthetic: boolean) => Promise<string | null>;
  readonly pieces: () => PieceTravelContract;
  /**
   * DM-08 cannot say which rows are a test account's (request R-0025), so where real ones live a
   * test account changes nothing here.
   */
  readonly production: boolean;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
