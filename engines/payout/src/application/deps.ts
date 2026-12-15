import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import { sagaStore } from '@kalakar/sagas';

export const ENGINE = 'ENG-05';
export const DATABASE = 'kalakar_eng_payout';
export const FORM = formOf(DATABASE);
/** DM-18's one kind for this engine: a piece's payout, keyed `order_…:piece_…`. */
export const SAGA_TYPE = 'artisan_payout';
/** DM-18 §10's principal, named on what the engine writes. It holds no permission (decision 0086). */
export const SCHEDULER = 'system:eng_payout.scheduler';
export const SAGAS = sagaStore(ENGINE);

export interface PayoutEngineDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  /** As the ledger: in production a test event starts nothing, because the ledger posts nothing. */
  readonly production: boolean;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export const nowOf = (deps: PayoutEngineDeps): Date => deps.now?.() ?? new Date();

export const sagaKey = (order: string, piece: string): string => `${order}:${piece}`;
