import { transaction } from '@kalakar/db';
import { newId, toDisplayId } from '@kalakar/ids';
import {
  LATE_CAPTURE_WAIT_MS,
  RUNNER,
  SAGAS,
  SAGA_TYPE,
  nowOf,
  type OrderEngineDeps,
} from './deps.js';

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error ? String(error.code) : 'unexpected';

/**
 * A failed payment's order, two hours on (decision 0097): the gateway is asked, outside any
 * transaction, and the order is given up only on its terminal answer; a payment still pending, or
 * a gateway that cannot answer, is asked again two hours later. Never a blind timer. Each saga
 * alone, so one refusal stops no other.
 */
export async function paymentDeadlines(deps: OrderEngineDeps): Promise<void> {
  const at = nowOf(deps);
  // Due at or before now: the window is [from, to), so `to` is just after now.
  const due = await SAGAS.dueWithin(deps.pool, SAGA_TYPE, new Date(0), new Date(at.getTime() + 1));
  for (const saga of due) {
    if (saga.status !== 'compensating' || saga.currentStep !== 'release_reservations') continue;
    try {
      const state = await deps.orders().state(saga.businessKey);
      if (state?.state !== 'placed' || state.paymentIntent === null) continue;
      const answer = await deps.payments().status(state.paymentIntent);
      if (answer.kind === 'captured') continue;
      if (answer.kind === 'failed') {
        // Order tells everyone; its OrderCancelled ends the saga.
        await deps.orders().cancel({
          order: saga.businessKey,
          reason: 'ORDER.PAYMENT_FAILED',
          refundOwed: false,
          actor: RUNNER,
          correlationId: toDisplayId('req', newId('req')),
        });
        continue;
      }
      await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
        const now = await SAGAS.lock(tx, saga.sagaId);
        if (now?.status !== 'compensating') return;
        await SAGAS.move(tx, now, {
          deadlineAt: new Date(at.getTime() + LATE_CAPTURE_WAIT_MS),
          at,
        });
      });
    } catch (error) {
      deps.alarm('eng_order.payment_not_settled', { saga: saga.sagaRef, error: codeOf(error) });
    }
  }
}
