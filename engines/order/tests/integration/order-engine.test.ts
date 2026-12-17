import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type {
  AvailabilityPaymentsContract,
  LateCaptureOutcome,
  OrderCommandsContract,
  OrderStateView,
  PaymentIntentsContract,
  PaymentStatusAnswer,
  RefundView,
  ReservationView,
} from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import {
  OrderCancelled,
  OrderPlaced,
  PaymentCaptured,
  PaymentFailed,
  ReservationReleased,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
  type FailureClass,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { sagaStore } from '@kalakar/sagas';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { paymentDeadlines } from '../../src/application/deadlines.js';
import { RUNNER, type OrderEngineDeps } from '../../src/application/deps.js';
import {
  lateRefundKey,
  orderFacts,
  paymentFacts,
  releases,
} from '../../src/application/payment-steps.js';

// ENG-01's payment steps (tasks 3.03, 3.19, 3.20; DM-18 §06; decision 0097). SVC-08, SVC-09 and
// SVC-10 are played here; the services together are the journey's. Every order, piece and amount
// is invented (§B14); every instant is set by the test.
const sagas = sagaStore('ENG-01');
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-17T06:00:00.000Z');
const MINUTE = 60_000;
const alarms: string[] = [];
const ref = (prefix: 'req' | 'order' | 'piece' | 'resv' | 'pay' | 'user' | 'listing') =>
  toDisplayId(prefix, newId(prefix, clock));

// ---- the services ENG-01 commands, played ---------------------------------------------------
type Call = readonly [string, Record<string, unknown>];
let calls: Call[] = [];
/** A command that fails once, as a network or a database may: injected per test. */
let failOnce: string | null = null;
const maybeFail = (name: string) => {
  if (failOnce === name) {
    failOnce = null;
    throw new Error(`injected failure: ${name}`);
  }
};
const reservations = new Map<string, ReservationView>();
let lateOutcome: LateCaptureOutcome = { kind: 'not_released' };
const orders = new Map<string, OrderStateView>();
const refunds = new Map<string, RefundView>();
let gatewaySays: PaymentStatusAnswer = { kind: 'unknown' };

const availability: AvailabilityPaymentsContract = {
  forPayment: (intent) =>
    Promise.resolve([...reservations.values()].filter((one) => one.paymentIntent === intent)),
  reservation: (one) => Promise.resolve(reservations.get(one) ?? null),
  confirmPayment(input) {
    maybeFail('confirmPayment');
    calls.push(['confirmPayment', { ...input }]);
    const mine = [...reservations.values()].filter(
      (one) => one.paymentIntent === input.paymentIntent,
    );
    for (const one of mine) {
      if (one.state === 'payment_pending')
        reservations.set(one.reservation, { ...one, state: 'confirmed' });
    }
    return Promise.resolve(mine.map((one) => reservations.get(one.reservation) ?? one));
  },
  releasePayment(input) {
    maybeFail('releasePayment');
    calls.push(['releasePayment', { ...input }]);
    const mine = [...reservations.values()].filter(
      (one) => one.paymentIntent === input.paymentIntent,
    );
    for (const one of mine) {
      if (one.state === 'payment_pending') {
        reservations.set(one.reservation, {
          ...one,
          state: 'released',
          closeReason: 'RESV.PAYMENT_FAILED',
        });
      }
    }
    return Promise.resolve(mine.map((one) => reservations.get(one.reservation) ?? one));
  },
  lateCapture(input) {
    maybeFail('lateCapture');
    calls.push(['lateCapture', { ...input }]);
    return Promise.resolve(lateOutcome);
  },
  releaseOrder: () => Promise.resolve([]),
};

const ordersStandIn: OrderCommandsContract = {
  state: (order) => Promise.resolve(orders.get(order) ?? null),
  paymentFailed(input) {
    maybeFail('paymentFailed');
    calls.push(['paymentFailed', { ...input }]);
    const found = orders.get(input.order);
    if (found === undefined) return Promise.reject(new Error('no order'));
    return Promise.resolve(found);
  },
  cancel(input) {
    maybeFail('cancel');
    calls.push(['cancel', { ...input }]);
    const found = orders.get(input.order);
    if (found === undefined) return Promise.reject(new Error('no order'));
    const after: OrderStateView = { ...found, state: 'cancelled' };
    orders.set(input.order, after);
    return Promise.resolve(after);
  },
};

const payments: Pick<PaymentIntentsContract, 'refund' | 'status'> = {
  refund(input) {
    maybeFail('refund');
    calls.push(['refund', { ...input }]);
    const made = refunds.get(input.key) ?? {
      refund: newUuidV7(clock),
      intent: input.intent,
      amountMinor: 100_000n,
      reasonCode: input.reasonCode,
      state: 'processing' as const,
      beforeInvoice: true,
      requestedAt: clock,
      completedAt: null,
    };
    refunds.set(input.key, made);
    return Promise.resolve(made);
  },
  status: () => Promise.resolve(gatewaySays),
};

const deps = (): OrderEngineDeps => ({
  pool,
  availability: () => availability,
  orders: () => ordersStandIn,
  payments: () => payments,
  alarm: (event) => {
    alarms.push(event);
  },
  now: () => clock,
});

// ---- events -----------------------------------------------------------------------------------
const envelope = (draft: EnvelopeDraft): Envelope => ({ ...draft, recorded_at: rfc3339(clock) });
const context = (actor = 'system:payment.gateway_recorder') => ({
  actor,
  correlationId: ref('req'),
  isSynthetic: true,
});

/** An order placed and its payment begun: one piece, held and paying. */
function anOrder() {
  const order = ref('order');
  const intent = ref('pay');
  const piece = ref('piece');
  const reservation = ref('resv');
  reservations.set(reservation, {
    reservation,
    state: 'payment_pending',
    origin: 'cart_hold',
    cart: newUuidV7(clock),
    pieces: [piece],
    holdExpiresAt: null,
    closeReason: null,
    order,
    paymentIntent: intent,
    isSynthetic: true,
  });
  orders.set(order, {
    order,
    state: 'placed',
    paymentIntent: intent,
    allocations: [
      { allocationId: newUuidV7(clock), piece, reservation, state: 'awaiting_confirmation' },
    ],
    isSynthetic: true,
  });
  const placed = envelope(
    OrderPlaced.create({
      aggregateId: order,
      context: context(ref('user')),
      occurredAt: clock,
      payload: {
        buyer_ref: ref('user'),
        currency_code: 'INR',
        items_total_minor: '100000',
        discount_minor: '0',
        payable_minor: '100000',
        lines: [
          {
            line_no: 1,
            line_kind: 'piece',
            listing_ref: ref('listing'),
            piece_ref: piece,
            quantity: 1,
            unit_price_minor: '100000',
            line_total_minor: '100000',
          },
        ],
        allocations: [
          {
            allocation_id: newUuidV7(clock),
            line_no: 1,
            reservation_ref: reservation,
            piece_ref: piece,
          },
        ],
        promise: {
          revision_no: 1,
          dispatch_by_date: '2026-12-19',
          delivery_earliest_date: '2026-12-21',
          delivery_latest_date: '2026-12-24',
          engine_rule_ref: 'promise.policy@1',
          promise_computation_id: newUuidV7(clock),
          serviceability_sync_id: newUuidV7(clock),
          promise_confidence_bp: null,
        },
      },
    }),
  );
  const captured = () =>
    envelope(
      PaymentCaptured.create({
        aggregateId: intent,
        context: context(),
        occurredAt: clock,
        payload: {
          order_ref: order,
          currency_code: 'INR',
          captured_minor: '100000',
          method: 'upi',
          captured_at: rfc3339(clock),
        },
      }),
    );
  const failedWith = (failureClass: FailureClass) =>
    envelope(
      PaymentFailed.create({
        aggregateId: intent,
        context: context(),
        occurredAt: clock,
        payload: { order_ref: order, failure_class: failureClass, failed_at: rfc3339(clock) },
      }),
    );
  const cancelled = (reason: 'ORDER.PAYMENT_FAILED' | 'ORDER.LATE_CAPTURE_REFUND') =>
    envelope(
      OrderCancelled.create({
        aggregateId: order,
        context: context(RUNNER),
        occurredAt: clock,
        payload: {
          reason_code: reason,
          refund_owed: reason !== 'ORDER.PAYMENT_FAILED',
          coupon_redemption_id: null,
        },
      }),
    );
  return { order, intent, piece, reservation, placed, captured, failedWith, cancelled };
}

const heldOf = (reservation: string): ReservationView => {
  const found = reservations.get(reservation);
  if (found === undefined) throw new Error('no such reservation');
  return found;
};
const sagaOf = async (order: string) => {
  const saga = await sagas.byKey(pool, 'consumer_order', order);
  if (saga === undefined) throw new Error('no saga');
  return saga;
};
const stepsOf = async (order: string) =>
  (await sagas.steps(pool, (await sagaOf(order)).sagaId)).map((step) => [
    step.stepName,
    step.outcome,
  ]);
const compensationsOf = async (order: string) =>
  (
    await server.asSuperuser(
      'kalakar_eng_order',
      `SELECT action, outcome, reason_code FROM app.compensation_log c
         JOIN app.saga_instance s USING (saga_id) WHERE s.business_key = $1 ORDER BY c.recorded_at, c.action`,
      [order],
    )
  ).map((row) => [row['action'], row['outcome'], row['reason_code']]);
const commanded = (name: string) => calls.filter(([n]) => n === name).map(([, input]) => input);
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : (error as Error).message;
  }
  return 'no refusal';
};

beforeAll(async () => {
  server = await startPostgres(['DM-18']);
  pool = createPool({ ...server.connection('kalakar_eng_order', 'kalakar_eng_order_app'), max: 4 });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  clock = new Date(clock.getTime() + 61 * MINUTE);
  calls = [];
  failOnce = null;
  alarms.length = 0;
  lateOutcome = { kind: 'not_released' };
  gatewaySays = { kind: 'unknown' };
});

describe('the saga starts with the order (DM-18 §06)', () => {
  it('waits for the payment, under fulfilment.policy@1, once however often it is told', async () => {
    const o = anOrder();
    expect(await orderFacts(deps()).handle(o.placed)).toBe('handled');
    expect(await orderFacts(deps()).handle(o.placed)).toBe('duplicate');
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'awaiting',
      currentStep: 'await_payment',
      rule: { ruleSet: 'fulfilment.policy', versionNo: 1 },
      isSynthetic: true,
    });
    expect(await stepsOf(o.order)).toEqual([['await_payment', 'pending']]);
  });

  it('asks for the order again when a payment arrives before it', async () => {
    const o = anOrder();
    expect(await codeOf(paymentFacts(deps()).handle(o.captured()))).toBe('FULFIL.NO_SAGA');
  });
});

describe('a payment taken (DM-11 §09)', () => {
  it('confirms the reservations with the capture, then waits to route the order', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    const capture = o.captured();
    await paymentFacts(deps()).handle(capture);
    expect(commanded('confirmPayment')).toEqual([
      {
        paymentIntent: o.intent,
        order: o.order,
        captureEventId: capture.event_id,
        actor: RUNNER,
        correlationId: capture.correlation_id,
      },
    ]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'awaiting',
      currentStep: 'route_by_hold_status',
    });
    expect(await stepsOf(o.order)).toEqual([
      ['await_payment', 'succeeded'],
      ['confirm_reservations', 'succeeded'],
      ['route_by_hold_status', 'pending'],
    ]);
    expect(await paymentFacts(deps()).handle(capture)).toBe('duplicate');
  });
});

describe('a payment that failed (blueprint §11; decision 0097)', () => {
  it('releases the pieces with the class, puts the bag back, and waits two hours for a late capture', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.failedWith('user_declined'));
    expect(commanded('releasePayment')).toEqual([
      expect.objectContaining({ paymentIntent: o.intent, failureClass: 'user_declined' }),
    ]);
    expect(commanded('paymentFailed')).toEqual([expect.objectContaining({ order: o.order })]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'compensating',
      currentStep: 'release_reservations',
      statusReasonCode: 'FULFIL.PAYMENT_FAILED',
      deadlineAt: new Date(clock.getTime() + 120 * MINUTE),
    });
    expect(await stepsOf(o.order)).toEqual([
      ['await_payment', 'failed'],
      ['release_reservations', 'succeeded'],
    ]);
    expect(await compensationsOf(o.order)).toEqual([
      ['release_reservation', 'succeeded', 'FULFIL.PAYMENT_FAILED'],
    ]);
  });

  it('never releases on a timeout, which may have succeeded', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.failedWith('gateway_timeout'));
    expect(calls).toEqual([]);
    expect((await sagaOf(o.order)).status).toBe('awaiting');
  });

  it('treats a payment SVC-08 released at two hours as failed', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    reservations.set(o.reservation, {
      ...heldOf(o.reservation),
      state: 'released',
      closeReason: 'RESV.PAYMENT_ABANDONED',
    });
    const released = envelope(
      ReservationReleased.create({
        aggregateId: o.reservation,
        context: context('system:availability.abandonment_sweeper'),
        occurredAt: clock,
        payload: {
          reason_code: 'RESV.PAYMENT_ABANDONED',
          closed_from: 'payment_pending',
          payment_failure_class: 'user_abandoned',
          pieces: [{ piece_ref: o.piece, seq: 2 }],
        },
      }),
    );
    await releases(deps()).handle(released);
    expect(commanded('paymentFailed')).toHaveLength(1);
    expect(commanded('releasePayment')).toEqual([]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'compensating',
      currentStep: 'release_reservations',
    });
  });
});

describe('a capture after the release (D-30, F-16; task 3.03)', () => {
  async function failedOrder() {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.failedWith('gateway_error'));
    calls = [];
    return o;
  }

  it('re-binds every piece still free, and the order goes on to be paid', async () => {
    const o = await failedOrder();
    lateOutcome = {
      kind: 'rebound',
      reservations: [heldOf(o.reservation)],
    };
    await paymentFacts(deps()).handle(o.captured());
    expect(commanded('lateCapture')).toHaveLength(1);
    expect(commanded('refund')).toEqual([]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'awaiting',
      currentStep: 'route_by_hold_status',
    });
    expect((await stepsOf(o.order)).slice(2)).toEqual([
      ['rebind_late_capture', 'succeeded'],
      ['confirm_reservations', 'succeeded'],
      ['route_by_hold_status', 'pending'],
    ]);
  });

  it('refunds when a piece found another buyer: cancelled first, then the money back, the credit to a person', async () => {
    const o = await failedOrder();
    lateOutcome = { kind: 'refund_required', takenPiece: o.piece };
    await paymentFacts(deps()).handle(o.captured());
    expect(calls.map(([name]) => name)).toEqual(['lateCapture', 'cancel', 'refund']);
    expect(commanded('cancel')).toEqual([
      expect.objectContaining({ reason: 'ORDER.LATE_CAPTURE_REFUND', refundOwed: true }),
    ]);
    expect(commanded('refund')).toEqual([
      expect.objectContaining({
        intent: o.intent,
        amountMinor: null,
        reasonCode: 'REFUND.LATE_CAPTURE',
        key: lateRefundKey(o.order),
      }),
    ]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'failed',
      statusReasonCode: 'FULFIL.LATE_CAPTURE',
    });
    expect(await compensationsOf(o.order)).toEqual(
      expect.arrayContaining([
        ['cancel_order', 'succeeded', 'FULFIL.LATE_CAPTURE'],
        ['refund_payment', 'succeeded', 'FULFIL.LATE_CAPTURE'],
        ['issue_apology_credit', 'manual_required', 'FULFIL.LATE_CAPTURE'],
      ]),
    );
    const queue = await sagas.exceptions(pool);
    expect(queue.filter((one) => one.businessKey === o.order).map((one) => one.action)).toEqual([
      'issue_apology_credit',
    ]);
    // Its own cancellation ends nothing more.
    expect(await orderFacts(deps()).handle(o.cancelled('ORDER.LATE_CAPTURE_REFUND'))).toBe(
      'handled',
    );
  });

  it('refunds a capture for an order given up already, and tells a person', async () => {
    const o = await failedOrder();
    await orderFacts(deps()).handle(o.cancelled('ORDER.PAYMENT_FAILED'));
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'failed',
      statusReasonCode: 'FULFIL.PAYMENT_FAILED',
    });
    expect(await compensationsOf(o.order)).toContainEqual([
      'cancel_order',
      'succeeded',
      'FULFIL.PAYMENT_FAILED',
    ]);
    await paymentFacts(deps()).handle(o.captured());
    expect(calls.map(([name]) => name)).toEqual(['refund']);
    expect(alarms).toEqual(['eng_order.capture_after_end']);
    // Any second path to the same refund asks with the same key.
    await paymentFacts(deps()).handle(o.captured());
    expect(new Set(commanded('refund').map((one) => one['key']))).toEqual(
      new Set([lateRefundKey(o.order)]),
    );
  });
});

describe('two hours after a failure (decision 0097)', () => {
  it('asks the gateway and gives the order up only on its terminal answer', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.failedWith('user_declined'));
    calls = [];
    clock = new Date(clock.getTime() + 119 * MINUTE);
    gatewaySays = { kind: 'failed', failureClass: 'user_declined' };
    await paymentDeadlines(deps());
    expect(commanded('cancel').filter((one) => one['order'] === o.order)).toEqual([]);
    clock = new Date(clock.getTime() + MINUTE);
    gatewaySays = { kind: 'pending' };
    await paymentDeadlines(deps());
    expect(commanded('cancel').filter((one) => one['order'] === o.order)).toEqual([]);
    expect((await sagaOf(o.order)).deadlineAt).toEqual(new Date(clock.getTime() + 120 * MINUTE));
    clock = new Date(clock.getTime() + 120 * MINUTE);
    gatewaySays = { kind: 'failed', failureClass: 'user_declined' };
    await paymentDeadlines(deps());
    expect(commanded('cancel').filter((one) => one['order'] === o.order)).toEqual([
      expect.objectContaining({
        order: o.order,
        reason: 'ORDER.PAYMENT_FAILED',
        refundOwed: false,
      }),
    ]);
  });
});

describe('a failure at every step (task 3.20)', () => {
  const steps: readonly (readonly [
    string,
    () => Promise<{ o: ReturnType<typeof anOrder>; event: () => Envelope }>,
  ])[] = [
    [
      'confirmPayment',
      async () => {
        const o = anOrder();
        await orderFacts(deps()).handle(o.placed);
        const capture = o.captured();
        return { o, event: () => capture };
      },
    ],
    [
      'releasePayment',
      async () => {
        const o = anOrder();
        await orderFacts(deps()).handle(o.placed);
        const failure = o.failedWith('user_declined');
        return { o, event: () => failure };
      },
    ],
    [
      'paymentFailed',
      async () => {
        const o = anOrder();
        await orderFacts(deps()).handle(o.placed);
        const failure = o.failedWith('insufficient_funds');
        return { o, event: () => failure };
      },
    ],
    ...(['lateCapture', 'cancel', 'refund'] as const).map(
      (name) =>
        [
          name,
          async () => {
            const o = anOrder();
            await orderFacts(deps()).handle(o.placed);
            await paymentFacts(deps()).handle(o.failedWith('gateway_error'));
            lateOutcome = { kind: 'refund_required', takenPiece: o.piece };
            const capture = o.captured();
            return { o, event: () => capture };
          },
        ] as const,
    ),
  ];

  it.each(steps)(
    'a failed %s leaves the saga as it was, and the event delivered again finishes it',
    async (name, setUp) => {
      const { o, event } = await setUp();
      const before = await sagaOf(o.order);
      const stepsBefore = await stepsOf(o.order);
      failOnce = name;
      await expect(paymentFacts(deps()).handle(event())).rejects.toThrow(
        `injected failure: ${name}`,
      );
      const after = await sagaOf(o.order);
      expect([after.status, after.currentStep, after.updatedAt]).toEqual([
        before.status,
        before.currentStep,
        before.updatedAt,
      ]);
      expect(await stepsOf(o.order)).toEqual(stepsBefore);
      expect(await paymentFacts(deps()).handle(event())).toBe('handled');
      const finished = await sagaOf(o.order);
      expect(finished.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
      // Asked again with the same refund key: one refund, however often it was asked for.
      if (name === 'refund' || name === 'cancel' || name === 'lateCapture') {
        expect(new Set(commanded('refund').map((one) => one['key']))).toEqual(
          new Set([lateRefundKey(o.order)]),
        );
        expect(finished.status).toBe('failed');
      }
    },
  );
});
