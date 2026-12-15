import type { Tx } from '@kalakar/db';
import {
  OrderDelivered,
  PayoutFailed,
  PayoutReleased,
  PayoutScheduled,
  rfc3339,
  type Envelope,
} from '@kalakar/events';
import { consumer, type Consumer } from '@kalakar/outbox';
import { ruleByPin } from '@kalakar/rules';
import { isPerson, isTerminal, type Saga } from '@kalakar/sagas';
import { PayoutEngineError } from '../domain/errors.js';
import { indiaDay, promiseOf, timingOf } from '../domain/timing.js';
import {
  FORM,
  SAGAS,
  SAGA_TYPE,
  SCHEDULER,
  nowOf,
  sagaKey,
  type PayoutEngineDeps,
} from './deps.js';

const later = (a: Date, b: Date): Date => (a > b ? a : b);

/** As the ledger: in production a test event starts nothing, because the ledger posts nothing for one. */
const skips = (deps: PayoutEngineDeps, envelope: Envelope) =>
  deps.production && envelope.is_synthetic;

/**
 * The clock starts (DM-18 §10): one saga per (order, piece), born at the delivered instant under the
 * `payout.timing` version in force then, its promise computed from it, and then waiting for the
 * ledger to schedule the payout. Under decision 0086 the ledger schedules it itself (decision 0083),
 * so `schedule_payout` is decided by the ledger's `PayoutScheduled`, not commanded.
 */
export function deliveries(deps: PayoutEngineDeps): Consumer {
  return consumer({
    group: 'eng_payout.delivery',
    topic: OrderDelivered.topic,
    eventTypes: [OrderDelivered.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (skips(deps, envelope)) return;
      const event = OrderDelivered.read(envelope);
      const deliveredAt = new Date(event.delivered_at);
      const at = later(nowOf(deps), deliveredAt);
      for (const piece of [...new Set(event.piece_refs)].toSorted()) {
        const { saga, started } = await SAGAS.start(tx, {
          type: SAGA_TYPE,
          businessKey: sagaKey(envelope.aggregate_id, piece),
          correlationId: envelope.correlation_id,
          isSynthetic: envelope.is_synthetic,
          step: 'record_delivery_clock',
          at: deliveredAt,
        });
        // The same piece of the same order told again: its clock started with the first.
        if (!started) continue;
        const promise = promiseOf(deliveredAt, timingOf((await ruleByPin(tx, saga.rule)).body));
        const { step } = await SAGAS.begin(tx, saga, 'record_delivery_clock', {
          request: { shipment: event.shipment_ref, evidence: event.evidence_ref },
          at,
        });
        await SAGAS.decide(tx, step, {
          outcome: 'succeeded',
          response: {
            delivered_at: event.delivered_at,
            due_on: promise.dueOn,
            due_at: rfc3339(promise.dueAt),
          },
          at,
        });
        await SAGAS.begin(tx, saga, 'schedule_payout', {
          request: { order: envelope.aggregate_id, piece },
          at,
        });
        await SAGAS.move(tx, saga, {
          status: 'awaiting',
          step: 'schedule_payout',
          deadlineAt: promise.dueAt,
          at,
        });
      }
    },
  });
}

/**
 * The ledger's payout events (DM-03 §11): scheduled, paid, failed. Each decides the step the saga
 * is waiting at; a failure goes to a person, as DM-18 has it while `transfer_retry_limit` is null.
 */
export function payouts(deps: PayoutEngineDeps): Consumer {
  return consumer({
    group: 'eng_payout.payout',
    topic: PayoutScheduled.topic,
    eventTypes: [PayoutScheduled.eventType, PayoutReleased.eventType, PayoutFailed.eventType],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: async (tx, envelope) => {
      if (skips(deps, envelope)) return;
      const at = nowOf(deps);
      if (envelope.event_type === PayoutScheduled.eventType) {
        const event = PayoutScheduled.read(envelope);
        const saga = await sagaFor(tx, event.order_ref, event.piece_ref);
        if (isTerminal(saga.status) || saga.currentStep !== 'schedule_payout') return;
        await whenScheduled(tx, saga, envelope.aggregate_id, event.due_on, at);
        return;
      }
      if (envelope.event_type === PayoutReleased.eventType) {
        const event = PayoutReleased.read(envelope);
        const saga = await sagaFor(tx, event.order_ref, event.piece_ref);
        if (isTerminal(saga.status)) return;
        await whenPaid(tx, saga, envelope, event.net_minor, at);
        return;
      }
      const event = PayoutFailed.read(envelope);
      const saga = await sagaFor(tx, event.order_ref, event.piece_ref);
      if (isTerminal(saga.status)) return;
      await whenFailed(tx, saga, event.failure_class, at);
    },
  });
}

async function sagaFor(tx: Tx, order: string, piece: string): Promise<Saga> {
  const saga = await SAGAS.byKey(tx, SAGA_TYPE, sagaKey(order, piece));
  if (saga === undefined) throw new PayoutEngineError('PAYOUT.NO_SAGA', `${order}:${piece}`);
  return saga;
}

async function whenScheduled(
  tx: Tx,
  saga: Saga,
  payout: string,
  dueOn: string,
  at: Date,
): Promise<void> {
  const { step } = await SAGAS.begin(tx, saga, 'schedule_payout', { at });
  await SAGAS.decide(tx, step, {
    outcome: 'succeeded',
    response: { payout, due_on: dueOn },
    at,
  });
  // The promise is the saga's deadline; a ledger date after it breaks the seven days (DM-18 §10).
  const promised = saga.deadlineAt === null ? null : indiaDay(saga.deadlineAt);
  if (promised !== null && dueOn > promised) {
    await SAGAS.compensate(tx, saga, {
      forStepSeq: step.stepSeq,
      action: 'raise_exception',
      reason: 'PAYOUT.LATE_SCHEDULE',
      outcome: 'manual_required',
      actor: SCHEDULER,
      at,
    });
  }
  await SAGAS.begin(tx, saga, 'check_return_window', { request: { due_on: promised }, at });
  await SAGAS.move(tx, saga, { step: 'check_return_window', at });
}

/**
 * The return window has closed with no return open: nothing can open one before Order publishes
 * `ReturnRequested` (stage 3). Then the saga waits for the transfer's outcome.
 */
export async function closeWindow(tx: Tx, saga: Saga, at: Date): Promise<Saga> {
  const { step } = await SAGAS.begin(tx, saga, 'check_return_window', { at });
  await SAGAS.decide(tx, step, { outcome: 'succeeded', response: { returns_open: 0 }, at });
  await SAGAS.begin(tx, saga, 'await_transfer_outcome', { at });
  return SAGAS.move(tx, saga, { step: 'await_transfer_outcome', at });
}

async function whenPaid(
  tx: Tx,
  saga: Saga,
  envelope: Envelope,
  netMinor: string,
  at: Date,
): Promise<void> {
  let current = saga.currentStep === 'check_return_window' ? await closeWindow(tx, saga, at) : saga;
  current = await SAGAS.move(tx, current, {
    status: 'running',
    step: 'await_transfer_outcome',
    at,
  });
  const { step } = await SAGAS.begin(tx, current, 'await_transfer_outcome', { at });
  await SAGAS.decide(tx, step, {
    outcome: 'succeeded',
    response: { payout: envelope.aggregate_id, net_minor: netMinor },
    at,
  });
  // The person who recorded the payment resolved each failure before it (C09: only a person may).
  if (isPerson(envelope.actor)) {
    for (const open of await SAGAS.exceptions(tx)) {
      if (open.sagaRef !== current.sagaRef || open.action !== 'retry_transfer') continue;
      await SAGAS.resolve(tx, current, {
        compensationId: open.compensationId,
        outcome: 'succeeded',
        reason: 'PAYOUT.PAID_AFTER_FAILURE',
        actor: envelope.actor,
        at,
      });
    }
  }
  await SAGAS.move(tx, current, { status: 'completed', at });
}

async function whenFailed(tx: Tx, saga: Saga, failureClass: string, at: Date): Promise<void> {
  const current =
    saga.currentStep === 'check_return_window' ? await closeWindow(tx, saga, at) : saga;
  const reason = `PAYOUT.${failureClass.toUpperCase()}`;
  const { step } = await SAGAS.begin(tx, current, 'await_transfer_outcome', { at });
  await SAGAS.decide(tx, step, { outcome: 'failed', reason, at });
  // With no retry figure, every failure goes to a person with its class (DM-18 §10).
  await SAGAS.compensate(tx, current, {
    forStepSeq: step.stepSeq,
    action: 'retry_transfer',
    reason,
    outcome: 'manual_required',
    actor: SCHEDULER,
    at,
  });
  if (current.status !== 'compensating') {
    await SAGAS.move(tx, current, {
      status: 'compensating',
      step: 'retry_transfer',
      reason: 'PAYOUT.TRANSFER_FAILED',
      at,
    });
  }
}
