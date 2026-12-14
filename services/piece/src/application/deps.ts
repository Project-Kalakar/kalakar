import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import type {
  ArtisanContract,
  MakerRateContract,
  MediaContract,
  StaffContract,
} from '@kalakar/contracts';

export const SERVICE = 'SVC-03';
export const DATABASE = 'kalakar_piece';
export const FORM = formOf(DATABASE);

export interface PieceDeps {
  readonly pool: Pool;
  /** The migrator login, used only to write an approved rule version as the owner (0056). */
  readonly owner: Pool;
  readonly access: () => AccessContract;
  readonly artisans: () => ArtisanContract;
  /** The maker's rate for a craft, from SVC-02, when a payout is agreed. */
  readonly rates?: () => MakerRateContract;
  readonly staff: () => StaffContract;
  /** For a condition note's photograph; throws when this deployment has no pictures. */
  readonly media: () => MediaContract;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
