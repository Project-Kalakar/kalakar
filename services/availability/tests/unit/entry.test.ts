import { describe, expect, it } from '@jest/globals';
import type { Pool } from '@kalakar/db';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { availabilityDesk } from '../../src/application/desk.js';

// SVC-08 refuses a malformed request by name before it reads anything (DM-11; decision 0089).
const untouched = {
  query: () => Promise.reject(new Error('the database was asked')),
  connect: () => Promise.reject(new Error('the database was asked')),
} as unknown as Pool;
const desk = availabilityDesk({
  pool: untouched,
  pieces: () => ({ pieces: () => Promise.reject(new Error('SVC-03 was asked')) }),
  payments: () => ({ status: () => Promise.reject(new Error('SVC-10 was asked')) }),
  production: false,
  alarm: () => undefined,
});
const good = {
  cart: newUuidV7(),
  piece: toDisplayId('piece', newId('piece')),
  actor: toDisplayId('user', newId('user')),
  correlationId: toDisplayId('req', newId('req')),
  isSynthetic: true,
};

describe('a malformed request', () => {
  it.each([
    ['a cart that is not a UUID', { cart: 'cart-1' }],
    ['a piece that is not a piece', { piece: 'order_01KCX0000000000000000000A1' }],
    ['an actor that is neither a person nor a principal', { actor: 'somebody' }],
    ['a correlation that is not a req_', { correlationId: 'trace-1' }],
  ])('refuses a hold with %s', async (_what, change) => {
    await expect(desk.reserve({ ...good, ...change })).rejects.toMatchObject({
      code: 'AVAIL.BAD_ENTRY',
    });
  });

  it("accepts Order's own principal as a guest's actor, up to the database", async () => {
    await expect(desk.reserve({ ...good, actor: 'system:order.cart' })).rejects.toThrow(
      'the database was asked',
    );
  });

  it.each([
    ['an order that is not an order', { order: 'piece_01KCX0000000000000000000A1' }],
    [
      'an intent that is not a payment intent',
      { paymentIntent: 'order_01KCX0000000000000000000A1' },
    ],
  ])('refuses to begin payment with %s', async (_what, change) => {
    await expect(
      desk.beginPayment({
        reservation: toDisplayId('resv', newId('resv')),
        cart: good.cart,
        order: toDisplayId('order', newId('order')),
        paymentIntent: toDisplayId('pay', newId('pay')),
        actor: good.actor,
        correlationId: good.correlationId,
        ...change,
      }),
    ).rejects.toMatchObject({ code: 'AVAIL.BAD_ENTRY' });
  });
});
