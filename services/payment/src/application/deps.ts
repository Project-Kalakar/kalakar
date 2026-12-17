import type { Pool } from '@kalakar/db';
import { formOf } from '@kalakar/outbox';
import type { AccessContract } from '@kalakar/permissions';
import type { PaymentGateway } from '../domain/gateway.js';

export const SERVICE = 'SVC-10';
export const DATABASE = 'kalakar_payment';
export const OWNER = 'kalakar_payment_owner';
export const FORM = formOf(DATABASE);
/** Payment's own principal, which records what the gateway said (decision 0097). */
export const RECORDER = 'system:payment.gateway_recorder';

export interface PaymentDeps {
  readonly pool: Pool;
  readonly access: () => AccessContract;
  /** A test account never takes a number of the real register: the series may have no gap. */
  readonly production: boolean;
  /** Razorpay, or development's stand-in; none in production until Razorpay is connected. */
  readonly gateway: PaymentGateway | null;
  /** Something a person should look at: names and counts, never a value. */
  readonly alarm: (event: string, fields: Readonly<Record<string, string | number>>) => void;
  /** The time a test may set rather than wait for. */
  readonly now?: () => Date;
}

export const nowOf = (deps: Pick<PaymentDeps, 'now'>): Date => deps.now?.() ?? new Date();
