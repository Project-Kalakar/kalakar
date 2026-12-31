import { guarded } from '@kalakar/permissions';
import { orderFigures } from './application/figures.js';
import { originalDispatch } from './application/reliability.js';
import {
  ACCESS,
  ORDER_FIGURES,
  type BusinessMonth,
  environment,
  AVAILABILITY,
  CATALOGUE_FEED,
  DELIVERY_PROMISE,
  ORDER,
  ORIGINAL_DISPATCH,
  ORDER_COMMANDS,
  ORDER_CLOSURE,
  PAYMENT_RECIPIENT,
  ORDER_REGISTER,
  ORDER_RETURNS,
  PAYMENT_INTENTS,
  PIECE_PAGE,
  VAULT,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, databaseSettings } from '@kalakar/db';
import { postgresSource } from '@kalakar/outbox';
import { vaultClient } from '@kalakar/privacy';
import { paymentRecipient } from './application/payment-recipient.js';
import { orderRegister } from './application/order-register.js';
import { readNote } from './application/return-note.js';
import { orderContract } from './application/contract.js';
import { DATABASE, FORM, SERVICE, type OrderDeps } from './application/deps.js';
import { orderCommands } from './application/payments.js';
import { decideReturn, receiveReturn, returnQueue } from './application/returns.js';
import { AUDIT_ACTIONS } from './events/audit-actions.js';
import { closeOrders, closureBuyer } from './application/shipments.js';
import { consignmentFacts, hubFacts } from './events/fulfilment.js';
import { confirmations, paymentFacts } from './events/payments.js';
import { reservationEnds } from './events/reservations.js';

/**
 * SVC-09, Order (DM-12; stage 3, decision 0093). Built so far: addresses, carts and the guest cart's
 * merge, checkout to a placed order under ENG-04's promise, the timeline, and a placed order
 * cancelled when its hold ends before payment. Payment (3.14 onward) waits for Razorpay.
 */
export const ORDER_MODULE: KalakarModule = {
  folder: 'services/order',
  auditActions: AUDIT_ACTIONS,
  start({ env, contracts, provide }) {
    const pool = createPool(databaseSettings(env, DATABASE));
    const deps: OrderDeps = {
      sampleNotes: environment(env) !== 'production',
      pool,
      vault: vaultClient(SERVICE, () => contracts.resolve(VAULT)),
      access: () => contracts.resolve(ACCESS),
      availability: () => contracts.resolve(AVAILABILITY),
      promise: () => contracts.resolve(DELIVERY_PROMISE),
      listings: () => contracts.resolve(CATALOGUE_FEED),
      pieces: () => contracts.resolve(PIECE_PAGE),
      payments: () => contracts.resolve(PAYMENT_INTENTS),
    };
    if (environment(env) !== 'production') provide(ORIGINAL_DISPATCH, originalDispatch(pool));
    provide(ORDER_FIGURES, {
      read: guarded(deps.access, 'order.view', ({ context }, month: BusinessMonth) =>
        orderFigures(pool, context.isSynthetic, month),
      ),
    });
    provide(ORDER, orderContract(deps));
    provide(PAYMENT_RECIPIENT, paymentRecipient(deps));
    provide(ORDER_REGISTER, orderRegister(deps));
    provide(ORDER_CLOSURE, {
      buyerFor: (order, at, synthetic) => closureBuyer(pool, order, at, synthetic),
    });
    provide(ORDER_COMMANDS, orderCommands(deps));
    provide(ORDER_RETURNS, {
      readNote: (caller, id) => readNote(deps, caller, id),
      queue: (caller, which) => returnQueue(deps, caller, which),
      decide: (caller, input) => decideReturn(deps, caller, input),
      receive: (caller, input) => receiveReturn(deps, caller, input),
    });
    return Promise.resolve({
      consumers: [
        reservationEnds(pool),
        paymentFacts(pool),
        confirmations(pool),
        hubFacts(pool),
        consignmentFacts(pool),
      ],
      jobs: [
        // F-14: delivered orders past their seven days, with no return open, close (DM-12 §04).
        {
          name: 'order.close',
          every: { kind: 'interval', ms: 3_600_000 },
          run: () => closeOrders(pool, new Date(), 'system:order.close_sweeper'),
        },
      ],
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
