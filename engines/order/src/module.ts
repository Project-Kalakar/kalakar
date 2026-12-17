import {
  AVAILABILITY_PAYMENTS,
  ORDER_COMMANDS,
  PAYMENT_INTENTS,
  PIECE_TRAVEL,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { paymentDeadlines } from './application/deadlines.js';
import { DATABASE, type OrderEngineDeps } from './application/deps.js';
import { fulfilmentFacts, qcFailure } from './application/fulfilment-steps.js';
import { orderFacts, paymentFacts, releases } from './application/payment-steps.js';

/**
 * ENG-01, the order-fulfilment saga (DM-18 §06; tasks 3.19, 3.20; decision 0097). One saga per
 * consumer order, keyed by it, started by `OrderPlaced`. Built so far: the payment, its failure
 * and its late capture, each step a command to SVC-08, SVC-09 and SVC-10 in DM-00 §22's order.
 */
export const ENG_ORDER: KalakarModule = {
  folder: 'engines/order',
  start({ env, contracts, alarm }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: OrderEngineDeps = {
      pool,
      availability: () => contracts.resolve(AVAILABILITY_PAYMENTS),
      orders: () => contracts.resolve(ORDER_COMMANDS),
      payments: () => contracts.resolve(PAYMENT_INTENTS),
      pieces: () => contracts.resolve(PIECE_TRAVEL),
      alarm: alarm ?? (() => undefined),
    };
    return Promise.resolve({
      consumers: [
        orderFacts(deps),
        paymentFacts(deps),
        releases(deps),
        ...fulfilmentFacts(deps, qcFailure(deps)),
      ],
      jobs: [
        {
          name: 'eng_order.payment_deadlines',
          every: { kind: 'interval', ms: 5 * 60_000 },
          run: () => paymentDeadlines(deps),
        },
      ],
      health: [
        {
          name: 'eng_order',
          check: async () => {
            await pool.query('SELECT 1 FROM app.saga_kind LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
