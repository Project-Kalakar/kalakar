import {
  DELIVERY_PROMISE,
  PIECE_TRAVEL,
  PROMISE_INPUTS,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { DATABASE, deliveryPromise } from './application/promise.js';

/**
 * ENG-04, the delivery promise (DM-18 §09; task 3.21, decision 0092): promise.policy, and the record
 * of every promise a buyer was shown at checkout or given as a revision. It consumes nothing.
 */
export const ENG_PROMISE: KalakarModule = {
  folder: 'engines/promise',
  auditActions: [],
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    provide(
      DELIVERY_PROMISE,
      deliveryPromise({
        pool,
        inputs: () => contracts.resolve(PROMISE_INPUTS),
        pieces: () => contracts.resolve(PIECE_TRAVEL),
      }),
    );
    return Promise.resolve({
      health: [
        {
          name: 'eng_promise',
          check: async () => {
            await pool.query('SELECT 1 FROM app.rule_version LIMIT 1');
          },
        },
      ],
      stop: () => pool.end(),
    });
  },
};
