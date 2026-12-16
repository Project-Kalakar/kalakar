import {
  ACCESS,
  AVAILABILITY,
  CATALOGUE_FEED,
  DELIVERY_PROMISE,
  ORDER,
  PIECE_PAGE,
  VAULT,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import { orderContract } from './application/contract.js';
import { DATABASE, FORM, SERVICE } from './application/deps.js';
import { reservationEnds } from './events/reservations.js';

/**
 * SVC-09, Order (DM-12; stage 3, decision 0093). Built so far: addresses, carts and the guest cart's
 * merge, checkout to a placed order under ENG-04's promise, the timeline, and a placed order
 * cancelled when its hold ends before payment. Payment (3.14 onward) waits for Razorpay.
 */
export const ORDER_MODULE: KalakarModule = {
  folder: 'services/order',
  auditActions: [],
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(
      ORDER,
      orderContract({
        pool,
        vault: vaultClient(SERVICE, () => contracts.resolve(VAULT)),
        access: () => contracts.resolve(ACCESS),
        availability: () => contracts.resolve(AVAILABILITY),
        promise: () => contracts.resolve(DELIVERY_PROMISE),
        listings: () => contracts.resolve(CATALOGUE_FEED),
        pieces: () => contracts.resolve(PIECE_PAGE),
      }),
    );
    return Promise.resolve({
      consumers: [reservationEnds(pool)],
      outboxes: [postgresSource({ service: 'order', pool, form: FORM })],
      health: [
        {
          name: 'order',
          check: async () => {
            await pool.query('SELECT 1 FROM app.order_transition LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
