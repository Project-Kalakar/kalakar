import type {
  AvailabilityContract,
  CatalogueFeedContract,
  DeliveryPromiseContract,
  PaymentIntentsContract,
  PiecePageContract,
} from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import type { VaultClient } from '@kalakar/privacy';

export const SERVICE = 'SVC-09';
export const DATABASE = 'kalakar_order';
export const FORM = formOf(DATABASE);
export const TOPIC = 'kalakar.demand.order.v1';
/** Order's own principal, the actor of a guest's hold (decisions 0089, 0093). */
export const GUEST_ACTOR = 'system:order.guest_cart';
/** A cart holds at most this many pieces. */
export const MOST_LINES = 20;

export interface OrderDeps {
  readonly sampleNotes?: boolean;
  readonly pool: Pool;
  readonly vault: VaultClient;
  readonly access: () => AccessContract;
  readonly availability: () => AvailabilityContract;
  readonly promise: () => DeliveryPromiseContract;
  readonly listings: () => CatalogueFeedContract;
  readonly pieces: () => PiecePageContract;
  /** SVC-10's intents: opened at Pay, asked about when the buyer walks away (decision 0097). */
  readonly payments: () => PaymentIntentsContract;
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<OrderDeps, 'now'>): Date => deps.now?.() ?? new Date();
