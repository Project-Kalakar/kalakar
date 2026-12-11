import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';

export const SERVICE = 'SVC-04';
export const DATABASE = 'kalakar_provenance';
export const FORM = formOf(DATABASE);

export interface ProvenanceDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
