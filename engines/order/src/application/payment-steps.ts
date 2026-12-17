import type { Tx } from '@kalakar/db';
import {
  OrderCancelled,
  OrderClosed,
  OrderDelivered,
  OrderPaid,
  OrderPlaced,
  PaymentCaptured,
  PaymentFailed,
  ReservationReleased,
  type Envelope,
} from '@kalakar/events';
import { consumer, type Consumer } from '@kalakar/outbox';
import { isTerminal, type Saga } from '@kalakar/sagas';
import { OrderEngineError } from '../domain/errors.js';
import { closed, delivered, whenPaid } from './fulfilment-steps.js';
import {
  FORM,
  LATE_CAPTURE_WAIT_MS,
  RUNNER,
  SAGAS,
  SAGA_TYPE,
  nowOf,
  type OrderEngineDeps,
} from './deps.js';

const commandOf = (envelope: Envelope) => ({
  actor: RUNNER,
  correlationId: envelope.correlation_id,
});

/** One refund for a payment that came too late, whichever path finds it (decision 0097). */
export const lateRefundKey = (order: string) => `${order}:late_capture_refund`;

/** The event claimed and its record written in one transaction, after the commands were issued. */
export function recorded(
  deps: OrderEngineDeps,
  spec: { readonly group: string; readonly topic: Consumer['topic'] },
  envelope: Envelope,
  effect: (tx: Tx) => Promise<void>,
): Promise<'handled' | 'duplicate'> {
  return consumer({
    group: spec.group,
    topic: spec.topic,
    eventTypes: [envelope.event_type],
    pool: deps.pool,
    form: FORM,
    isolation: 'READ COMMITTED',
    effect: (tx) => effect(tx),
  }).handle(envelope);
}

async function sagaOf(deps: OrderEngineDeps, order: string): Promise<Saga> {
  const saga = await SAGAS.byKey(deps.pool, SAGA_TYPE, order);
  if (saga === undefined) throw new OrderEngineError('FULFIL.NO_SAGA', order);
  return saga;
}

/** The saga as it is now, locked; undefined when it has ended since it was read. */
async function live(tx: Tx, saga: Saga): Promise<Saga | undefined> {
  const now = await SAGAS.lock(tx, saga.sagaId);
  return now === undefined || isTerminal(now.status) ? undefined : now;
}

async function lastStepSeq(tx: Tx, saga: Saga): Promise<number> {
  const steps = await SAGAS.steps(tx, saga.sagaId);
  return steps.at(-1)?.stepSeq ?? 1;
}

/** Waiting where the order goes next: routing it, once Order says it is paid (stage 3, item 2). */
async function confirmedThen(tx: Tx, saga: Saga, at: Date, response: unknown): Promise<void> {
  const { step } = await SAGAS.begin(tx, saga, 'confirm_reservations', { at });
  await SAGAS.decide(tx, step, { outcome: 'succeeded', response, at });
  const moved = await SAGAS.move(tx, saga, {
    status: 'running',
    step: 'route_by_hold_status',
    at,
  });
  await SAGAS.begin(tx, moved, 'route_by_hold_status', { at });
  await SAGAS.move(tx, moved, { status: 'awaiting', deadlineAt: null, at });
}

/**
 * `eng_order.order` (DM-18 §06): `OrderPlaced` starts the saga at `await_payment`, under the
 * `fulfilment.policy` version in force; `OrderCancelled` ends it, unless the cancellation was this
 * engine's own after a late capture, which it records itself.
 */
export function orderFacts(deps: OrderEngineDeps): Consumer {
  const spec = { group: 'eng_order.order', topic: OrderPlaced.topic } as const;
  return {
    ...spec,
    eventTypes: [
      OrderPlaced.eventType,
      OrderPaid.eventType,
      OrderCancelled.eventType,
      OrderDelivered.eventType,
      OrderClosed.eventType,
    ],
    async handle(envelope) {
      if (envelope.event_type === OrderPaid.eventType) {
        return recorded(deps, spec, envelope, await whenPaid(deps, envelope));
      }
      return recorded(deps, spec, envelope, async (tx) => {
        const at = nowOf(deps);
        if (envelope.event_type === OrderDelivered.eventType) return delivered(deps, tx, envelope);
        if (envelope.event_type === OrderClosed.eventType) return closed(deps, tx, envelope);
        if (envelope.event_type === OrderPlaced.eventType) {
          const { saga, started } = await SAGAS.start(tx, {
            type: SAGA_TYPE,
            businessKey: envelope.aggregate_id,
            correlationId: envelope.correlation_id,
            isSynthetic: envelope.is_synthetic,
            step: 'await_payment',
            at: new Date(envelope.occurred_at),
          });
          if (!started) return;
          const placed = OrderPlaced.read(envelope);
          await SAGAS.begin(tx, saga, 'await_payment', {
            request: {
              payable_minor: placed.payable_minor,
              reservations: placed.allocations.map((one) => one.reservation_ref),
              // Each piece's price, for a refund of one piece (F-03).
              prices: Object.fromEntries(
                placed.lines.map((line) => [line.piece_ref, line.line_total_minor]),
              ),
            },
            at,
          });
          await SAGAS.move(tx, saga, { status: 'awaiting', at });
          return;
        }
        const cancelled = OrderCancelled.read(envelope);
        // This engine's own cancellations are recorded where it made them.
        if (
          cancelled.reason_code === 'ORDER.LATE_CAPTURE_REFUND' ||
          cancelled.reason_code === 'ORDER.QC_FULL_REFUND'
        ) {
          return;
        }
        const found = await SAGAS.byKey(tx, SAGA_TYPE, envelope.aggregate_id);
        if (found === undefined) return;
        const saga = await live(tx, found);
        if (saga === undefined) return;
        if (saga.status === 'compensating') {
          await SAGAS.compensate(tx, saga, {
            forStepSeq: await lastStepSeq(tx, saga),
            action: 'cancel_order',
            reason: 'FULFIL.PAYMENT_FAILED',
            outcome: 'succeeded',
            actor: RUNNER,
            at,
          });
        }
        await SAGAS.move(tx, saga, {
          status: 'failed',
          reason:
            cancelled.reason_code === 'ORDER.PAYMENT_FAILED'
              ? 'FULFIL.PAYMENT_FAILED'
              : 'FULFIL.CANCELLED',
          at,
        });
      });
    },
  };
}

/** The refund path of D-30: the order cancelled while it can be, then the money sent back. */
async function refundLate(
  deps: OrderEngineDeps,
  envelope: Envelope,
  order: string,
  placed: boolean,
): Promise<string> {
  const command = commandOf(envelope);
  if (placed) {
    await deps.orders().cancel({
      order,
      reason: 'ORDER.LATE_CAPTURE_REFUND',
      refundOwed: true,
      ...command,
    });
  }
  const refund = await deps.payments().refund({
    intent: envelope.aggregate_id,
    amountMinor: null,
    reasonCode: 'REFUND.LATE_CAPTURE',
    key: lateRefundKey(order),
    ...command,
  });
  return refund.refund;
}

async function whenCaptured(deps: OrderEngineDeps, envelope: Envelope) {
  const spec = { group: 'eng_order.payment', topic: PaymentCaptured.topic } as const;
  const event = PaymentCaptured.read(envelope);
  const order = event.order_ref;
  const intent = envelope.aggregate_id;
  const command = commandOf(envelope);
  const saga = await sagaOf(deps, order);

  if (isTerminal(saga.status)) {
    // The order was given up before the money came: it goes back, and a person is told.
    await refundLate(deps, envelope, order, false);
    deps.alarm('eng_order.capture_after_end', { order });
    return recorded(deps, spec, envelope, () => Promise.resolve());
  }

  if (saga.status !== 'compensating') {
    const confirmed = await deps.availability().confirmPayment({
      paymentIntent: intent,
      order,
      captureEventId: envelope.event_id,
      ...command,
    });
    if (confirmed.every((one) => one.state === 'confirmed')) {
      return recorded(deps, spec, envelope, async (tx) => {
        const now = await live(tx, saga);
        if (now?.currentStep !== 'await_payment') return;
        const at = nowOf(deps);
        const { step } = await SAGAS.begin(tx, now, 'await_payment', { at });
        await SAGAS.decide(tx, step, { outcome: 'succeeded', response: { intent }, at });
        await confirmedThen(tx, now, at, { reservations: confirmed.map((one) => one.reservation) });
      });
    }
  }

  // F-16 (DM-11 §08, D-30): the reservations were released before the money came.
  const state = await deps.orders().state(order);
  const placed = state?.state === 'placed';
  const outcome = placed
    ? await deps.availability().lateCapture({
        paymentIntent: intent,
        order,
        captureEventId: envelope.event_id,
        ...command,
      })
    : null;
  if (outcome?.kind === 'rebound') {
    return recorded(deps, spec, envelope, async (tx) => {
      const now = await live(tx, saga);
      if (now === undefined) return;
      const at = nowOf(deps);
      const { step } = await SAGAS.begin(tx, now, 'rebind_late_capture', { at });
      await SAGAS.decide(tx, step, {
        outcome: 'succeeded',
        response: { reservations: outcome.reservations.map((one) => one.reservation) },
        at,
      });
      const moved = await SAGAS.move(tx, now, {
        status: 'running',
        step: 'confirm_reservations',
        deadlineAt: null,
        at,
      });
      await confirmedThen(tx, moved, at, { rebound: true });
    });
  }
  const refund = await refundLate(deps, envelope, order, placed);
  return recorded(deps, spec, envelope, async (tx) => {
    const now = await live(tx, saga);
    if (now === undefined) return;
    const at = nowOf(deps);
    let current = now;
    if (current.status !== 'compensating') {
      current = await SAGAS.move(tx, current, {
        status: 'compensating',
        step: 'rebind_late_capture',
        reason: 'FULFIL.LATE_CAPTURE',
        at,
      });
    }
    if (outcome !== null) {
      const { step } = await SAGAS.begin(tx, current, 'rebind_late_capture', { at });
      await SAGAS.decide(tx, step, {
        outcome: 'failed',
        reason: 'RESV.PIECE_TAKEN',
        response: outcome.kind === 'refund_required' ? { taken: outcome.takenPiece } : {},
        at,
      });
    }
    const { step } = await SAGAS.begin(tx, current, 'refund_payment', {
      request: { intent, key: lateRefundKey(order) },
      at,
    });
    await SAGAS.decide(tx, step, { outcome: 'succeeded', response: { refund }, at });
    const log = (action: string, outcome: 'succeeded' | 'manual_required') =>
      SAGAS.compensate(tx, current, {
        forStepSeq: step.stepSeq,
        action,
        reason: 'FULFIL.LATE_CAPTURE',
        outcome,
        actor: RUNNER,
        at,
      });
    if (placed) await log('cancel_order', 'succeeded');
    await log('refund_payment', 'succeeded');
    // fulfilment.policy v1's apology credit is null: a person decides it (DM-18 §06, R27).
    await log('issue_apology_credit', 'manual_required');
    await SAGAS.move(tx, current, {
      status: 'failed',
      step: 'refund_payment',
      reason: 'FULFIL.LATE_CAPTURE',
      at,
    });
  });
}

/** A payment that failed for good: its pieces let go, the bag put back, two hours to wait (0097). */
async function failed(
  deps: OrderEngineDeps,
  tx: Tx,
  saga: Saga,
  reason: string,
  response: unknown,
): Promise<void> {
  const now = await live(tx, saga);
  if (now?.status !== 'awaiting' || now.currentStep !== 'await_payment') return;
  const at = nowOf(deps);
  const { step: waited } = await SAGAS.begin(tx, now, 'await_payment', { at });
  await SAGAS.decide(tx, waited, { outcome: 'failed', reason, at });
  const moved = await SAGAS.move(tx, now, {
    status: 'compensating',
    step: 'release_reservations',
    reason: 'FULFIL.PAYMENT_FAILED',
    deadlineAt: new Date(at.getTime() + LATE_CAPTURE_WAIT_MS),
    at,
  });
  const { step } = await SAGAS.begin(tx, moved, 'release_reservations', { at });
  await SAGAS.decide(tx, step, { outcome: 'succeeded', response, at });
  await SAGAS.compensate(tx, moved, {
    forStepSeq: step.stepSeq,
    action: 'release_reservation',
    reason: 'FULFIL.PAYMENT_FAILED',
    outcome: 'succeeded',
    actor: RUNNER,
    at,
  });
}

/**
 * `eng_order.payment` (DM-18 §06, DM-11 §09): the capture confirms, or arrives late and re-binds or
 * is refunded; a failure releases. Every command is issued before the record, in DM-00 §22's order,
 * and each is idempotent by what it cites, so a redelivery repeats nothing.
 */
export function paymentFacts(deps: OrderEngineDeps): Consumer {
  return {
    group: 'eng_order.payment',
    topic: PaymentCaptured.topic,
    eventTypes: [PaymentCaptured.eventType, PaymentFailed.eventType],
    async handle(envelope) {
      if (envelope.event_type === PaymentCaptured.eventType) return whenCaptured(deps, envelope);
      const spec = { group: 'eng_order.payment', topic: PaymentFailed.topic } as const;
      const event = PaymentFailed.read(envelope);
      const saga = await sagaOf(deps, event.order_ref);
      // A timeout may have succeeded: it is never a reason to release (DM-11 §07).
      if (
        event.failure_class === 'gateway_timeout' ||
        saga.status !== 'awaiting' ||
        saga.currentStep !== 'await_payment'
      ) {
        return recorded(deps, spec, envelope, () => Promise.resolve());
      }
      const command = commandOf(envelope);
      const released = await deps.availability().releasePayment({
        paymentIntent: envelope.aggregate_id,
        failureClass: event.failure_class,
        ...command,
      });
      await deps.orders().paymentFailed({ order: event.order_ref, ...command });
      return recorded(deps, spec, envelope, (tx) =>
        failed(deps, tx, saga, `PAYMENT.${event.failure_class.toUpperCase()}`, {
          released: released.map((one) => one.reservation),
        }),
      );
    },
  };
}

/**
 * `eng_order.reservation` (DM-18 §13): a payment released by SVC-08 itself, at two hours on the
 * gateway's terminal answer or by break-glass, is a failed payment like any other.
 */
export function releases(deps: OrderEngineDeps): Consumer {
  const spec = { group: 'eng_order.reservation', topic: ReservationReleased.topic } as const;
  return {
    ...spec,
    eventTypes: [ReservationReleased.eventType],
    async handle(envelope) {
      const event = ReservationReleased.read(envelope);
      const paying =
        event.closed_from === 'payment_pending' &&
        (event.reason_code === 'RESV.PAYMENT_ABANDONED' ||
          event.reason_code === 'RESV.FORCE_RELEASED');
      const view = paying ? await deps.availability().reservation(envelope.aggregate_id) : null;
      const order = view?.order ?? null;
      if (order === null) return recorded(deps, spec, envelope, () => Promise.resolve());
      const saga = await SAGAS.byKey(deps.pool, SAGA_TYPE, order);
      if (saga?.status !== 'awaiting' || saga.currentStep !== 'await_payment') {
        return recorded(deps, spec, envelope, () => Promise.resolve());
      }
      await deps.orders().paymentFailed({ order, ...commandOf(envelope) });
      return recorded(deps, spec, envelope, (tx) =>
        failed(deps, tx, saga, event.reason_code, { released: [envelope.aggregate_id] }),
      );
    },
  };
}
