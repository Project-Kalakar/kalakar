import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';

export const SERVICE = 'SVC-10';
export const DATABASE = 'kalakar_payment';
export const OWNER = 'kalakar_payment_owner';
export const FORM = formOf(DATABASE);

export interface PaymentDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  /** A test account never takes a number of the real register: the series may have no gap. */
  readonly production: boolean;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
