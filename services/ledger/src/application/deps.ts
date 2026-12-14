import type { PieceTermsContract } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';

export const SERVICE = 'SVC-13';
export const DATABASE = 'kalakar_ledger';
export const OWNER = 'kalakar_ledger_owner';
export const FORM = formOf(DATABASE);

export interface LedgerDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  readonly terms: () => PieceTermsContract;
  /** There is one reserve, so in production a test account moves no money and no test event posts. */
  readonly production: boolean;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}
