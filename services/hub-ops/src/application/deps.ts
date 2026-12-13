import type {
  LogisticsContract,
  ManifestContract,
  MediaContract,
  PieceTravelContract,
  StaffContract,
} from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';

export const SERVICE = 'SVC-12';
export const DATABASE = 'kalakar_hub';
export const OWNER = 'kalakar_hub_owner';
export const FORM = formOf(DATABASE);

export interface HubDeps {
  readonly pool: Pool;
  /** Writes one thing only: a standard two founders approved (decision 0075). */
  readonly owner: Pool;
  readonly access: () => AccessContract;
  readonly staff: () => Pick<StaffContract, 'requestApproval'>;
  readonly pieces: () => PieceTravelContract;
  readonly manifest: () => ManifestContract;
  readonly parcels: () => Pick<LogisticsContract, 'findParcel'>;
  readonly media: () => Pick<MediaContract, 'viewAsset'>;
  /** DM-09 cannot say which rows are a test account's (request R-0032), as DM-08 cannot (R-0025). */
  readonly production: boolean;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
