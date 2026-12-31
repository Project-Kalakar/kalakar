import type { Caller } from '@kalakar/permissions';
import { z } from 'zod';
import { contract } from './registry.js';

const id = (kind: string) =>
  z.string().regex(new RegExp('^' + kind + '_[0-7][0-9A-HJKMNP-TV-Z]{25}$'));
const ref = id('order');
const money = z.string().regex(/^(0|[1-9][0-9]{0,18})$/);
const state = z.enum(['placed', 'paid', 'fulfilling', 'delivered', 'closed', 'cancelled']);
const instant = z.iso.datetime();
export const orderRegisterQuery = z.strictObject({
  before: ref.optional(),
  state: state.optional(),
});
export const orderRegisterLookup = z.strictObject({ order: ref });
const summary = z.strictObject({
  order: ref,
  state,
  placedAt: instant,
  payableMinor: money,
  pieces: z.int().nonnegative(),
  isSynthetic: z.boolean(),
  buyer: id('user'),
  hasPayment: z.boolean(),
});
export const orderRegisterPage = z.strictObject({ items: z.array(summary), next: ref.nullable() });
const payment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('not_linked') }),
  z.strictObject({ kind: z.literal('unavailable') }),
  z.strictObject({
    kind: z.literal('recorded'),
    intent: id('pay'),
    state: z.enum([
      'created',
      'pending',
      'captured',
      'failed',
      'cancelled',
      'expired',
      'refunded',
      'partly_refunded',
    ]),
    capturedMinor: money,
    refundedMinor: money,
    capturedAt: instant.nullable(),
    gateway: z.enum(['stand_in', 'razorpay']),
  }),
]);
export const orderRegisterRecord = summary.extend({
  payment,
  cancelReason: z.string().nullable(),
  lines: z.array(
    z.strictObject({
      lineNo: z.int().positive(),
      piece: id('piece'),
      listing: id('listing'),
      unitPriceMinor: money,
    }),
  ),
  promise: z.strictObject({
    dispatchBy: z.iso.date(),
    deliveryEarliest: z.iso.date(),
    deliveryLatest: z.iso.date(),
  }),
  timeline: z.array(
    z.strictObject({
      kind: z.string(),
      confidence: z.enum(['confirmed', 'reported', 'expected']),
      occurredAt: instant,
      expectedOn: z.iso.date().nullable(),
    }),
  ),
  returns: z.array(
    z.strictObject({
      piece: id('piece'),
      state: z.enum(['requested', 'approved', 'declined', 'received', 'refunded', 'closed']),
      requestedAt: instant,
      claim: z.enum([
        'RET.DAMAGED_IN_TRANSIT',
        'RET.MISDESCRIBED',
        'RET.NATURAL_VARIATION',
        'RET.CHANGED_MIND',
      ]),
    }),
  ),
});
export type OrderRegisterQuery = z.infer<typeof orderRegisterQuery>;
export type RegisteredOrder = z.infer<typeof orderRegisterRecord>;
export interface OrderRegister {
  readonly page: (
    caller: Caller,
    input: OrderRegisterQuery,
  ) => Promise<z.infer<typeof orderRegisterPage>>;
  readonly read: (
    caller: Caller,
    input: z.infer<typeof orderRegisterLookup>,
  ) => Promise<RegisteredOrder>;
}
export const ORDER_REGISTER = contract<OrderRegister>('order.register');
