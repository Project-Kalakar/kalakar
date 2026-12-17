import type {
  AvailabilityPaymentsContract,
  OrderCommandsContract,
  PaymentIntentsContract,
  PieceTravelContract,
} from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import { sagaStore } from '@kalakar/sagas';

export const ENGINE = 'ENG-01';
export const DATABASE = 'kalakar_eng_order';
export const FORM = formOf(DATABASE);
/** DM-18 §06's one kind: a consumer order, keyed `order_…`, from placing to its return window. */
export const SAGA_TYPE = 'consumer_order';
/** ENG-01's principal, named on every command it issues and every compensation it logs. */
export const RUNNER = 'system:eng_order.saga_runner';
/**
 * How long a failed payment's order waits for a capture the gateway may still send before the
 * gateway is asked and the order given up: blueprint §12's two hours, as DM-11 §07 uses them.
 */
export const LATE_CAPTURE_WAIT_MS = 2 * 60 * 60_000;
export const SAGAS = sagaStore(ENGINE);

export interface OrderEngineDeps {
  readonly pool: Pool;
  readonly availability: () => AvailabilityPaymentsContract;
  readonly orders: () => OrderCommandsContract;
  readonly payments: () => Pick<PaymentIntentsContract, 'refund' | 'status'>;
  /** SVC-03's read of each sold piece's posture and place, for routing (DM-18 §06). */
  readonly pieces: () => Pick<PieceTravelContract, 'pieces'>;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<OrderEngineDeps, 'now'>): Date => deps.now?.() ?? new Date();
