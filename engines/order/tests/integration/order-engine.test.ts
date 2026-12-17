import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type {
  AvailabilityPaymentsContract,
  LateCaptureOutcome,
  OrderCommandsContract,
  OrderStateView,
  PaymentIntentsContract,
  PaymentStatusAnswer,
  PieceTravelContract,
  RefundView,
  TravelPiece,
  ReservationView,
} from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import {
  BatchReconciled,
  ItemDispatched,
  ItemPacked,
  ItemReceived,
  OrderCancelled,
  OrderClosed,
  OrderDelivered,
  OrderPaid,
  OrderPlaced,
  PaymentCaptured,
  PaymentFailed,
  PieceReadyReported,
  QCFailed,
  QCPassed,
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
import { fulfilmentFacts, qcFailure } from '../../src/application/fulfilment-steps.js';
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
  startFulfilment(input) {
    maybeFail('startFulfilment');
    calls.push(['startFulfilment', { ...input }]);
    const found = orders.get(input.order);
    if (found === undefined) return Promise.reject(new Error('no order'));
    const after: OrderStateView = { ...found, state: 'fulfilling' };
    orders.set(input.order, after);
    return Promise.resolve(after);
  },
  releaseObject(input) {
    maybeFail('releaseObject');
    calls.push(['releaseObject', { ...input }]);
    const found = orders.get(input.order);
    if (found === undefined) return Promise.reject(new Error('no order'));
    const after: OrderStateView = {
      ...found,
      allocations: found.allocations.map((one) =>
        one.piece === input.piece ? { ...one, state: 'released' } : one,
      ),
    };
    orders.set(input.order, after);
    return Promise.resolve(after);
  },
  parcelOf: () => Promise.resolve(null),
};

/** SVC-03's postures, as a test sets them. */
const postures = new Map<string, TravelPiece['stockPosture']>();
/** Where a piece is, when a test says so: otherwise with its maker for a village piece. */
const locations = new Map<string, TravelPiece['location']>();
const pieceTravel: Pick<PieceTravelContract, 'pieces'> = {
  pieces: (refs) =>
    Promise.resolve(
      refs.map((piece) => ({
        piece,
        artisan: toDisplayId('artisan', newId('artisan')),
        craft: toDisplayId('craft', newId('craft')),
        clusterId: newUuidV7(),
        state: 'sold' as const,
        location:
          locations.get(piece) ??
          (postures.get(piece) === 'village_held'
            ? ('with_artisan' as const)
            : ('at_hub' as const)),
        stockPosture: postures.get(piece) ?? 'hub_held',
        weightG: null,
        verificationRef: null,
        isSynthetic: true,
      })),
    ),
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
  pieces: () => pieceTravel,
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

describe('what fault batch AG found', () => {
  it('is not ended by its own late-capture cancellation while its refund is still owed (AG45)', async () => {
    const o = anOrder();
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.failedWith('gateway_error'));
    lateOutcome = { kind: 'refund_required', takenPiece: o.piece };
    const capture = o.captured();
    const before = await sagaOf(o.order);
    failOnce = 'refund';
    await expect(paymentFacts(deps()).handle(capture)).rejects.toThrow('injected failure: refund');
    // Order cancelled it before the refund failed: its OrderCancelled arrives first.
    await orderFacts(deps()).handle(o.cancelled('ORDER.LATE_CAPTURE_REFUND'));
    const between = await sagaOf(o.order);
    expect([between.status, between.updatedAt]).toEqual([before.status, before.updatedAt]);
    alarms.length = 0;
    await paymentFacts(deps()).handle(capture);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'failed',
      statusReasonCode: 'FULFIL.LATE_CAPTURE',
    });
    expect(alarms).toEqual([]);
  });

  it('gives no order up at two hours when the gateway took the money or cannot say (AG49)', async () => {
    for (const answer of [{ kind: 'captured' }, { kind: 'unknown' }] as const) {
      const o = anOrder();
      await orderFacts(deps()).handle(o.placed);
      await paymentFacts(deps()).handle(o.failedWith('user_declined'));
      calls = [];
      clock = new Date(clock.getTime() + 120 * MINUTE);
      gatewaySays = answer;
      await paymentDeadlines(deps());
      expect(commanded('cancel').filter((one) => one['order'] === o.order)).toEqual([]);
    }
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

describe('fulfilment, piece by piece (DM-18 §06; task 3.19)', () => {
  const hub = () => fulfilmentFacts(deps(), qcFailure(deps()));
  const send = async (event: Envelope) => {
    const [pieces, village] = hub();
    const target =
      event.event_type === PieceReadyReported.eventType
        ? village
        : event.event_type === OrderPaid.eventType || event.event_type === OrderDelivered.eventType
          ? orderFacts(deps())
          : pieces;
    if (target === undefined) throw new Error('no consumer');
    return target.handle(event);
  };
  const piece = (
    eventType: 'QCPassed' | 'ItemPacked' | 'ItemDispatched' | 'ItemReceived',
    ref: string,
  ) => {
    const shared = {
      aggregateId: ref,
      context: context('system:hub_ops.floor'),
      occurredAt: clock,
    };
    switch (eventType) {
      case 'QCPassed':
        return envelope(
          QCPassed.create({
            ...shared,
            payload: {
              piece_ref: ref,
              qc_ref: toDisplayId('qc', newId('qc')),
              attempt_no: 1,
              craft_ref: toDisplayId('craft', newId('craft')),
              checklist_version: 'qc.checklist.sample@1',
              items_checked: 3,
              inspector: toDisplayId('user', newId('user')),
              inspected_at: rfc3339(clock),
              reason_code: 'QC.PASSED',
            },
          }),
        );
      case 'ItemPacked':
        return envelope(
          ItemPacked.create({
            ...shared,
            payload: {
              piece_ref: ref,
              hub_ref: newUuidV7(),
              order_ref: null,
              fragility_class: 'fragile',
              spec_version: 'packing.spec@1',
              gross_weight_g: 900,
              length_mm: 300,
              width_mm: 200,
              height_mm: 150,
              packed_at: rfc3339(clock),
            },
          }),
        );
      case 'ItemDispatched':
        return envelope(
          ItemDispatched.create({
            ...shared,
            payload: {
              piece_ref: ref,
              hub_ref: newUuidV7(),
              courier_code: 'STANDIN',
              awb: 'SI0000000001',
              dispatched_at: rfc3339(clock),
            },
          }),
        );
      case 'ItemReceived':
        return envelope(
          ItemReceived.create({
            ...shared,
            payload: {
              piece_ref: ref,
              hub_ref: newUuidV7(),
              hub_code: 'HUB_SAMPLE',
              bin_code: 'A-01-01',
              arrival_kind: 'cluster_batch',
              condition: 'sound',
              batch_ref: null,
              line_ref: null,
              received_at: rfc3339(clock),
              clock_offset_ms: 0,
            },
          }),
        );
    }
  };
  const failed = (ref: string, verdict: 'failed_minor' | 'failed_major') =>
    envelope(
      QCFailed.create({
        aggregateId: ref,
        context: context('system:hub_ops.floor'),
        occurredAt: clock,
        payload: {
          piece_ref: ref,
          qc_ref: toDisplayId('qc', newId('qc')),
          attempt_no: 1,
          craft_ref: toDisplayId('craft', newId('craft')),
          checklist_version: 'qc.checklist.sample@1',
          items_checked: 3,
          inspector: toDisplayId('user', newId('user')),
          inspected_at: rfc3339(clock),
          reason_code: 'QC.FAILED',
          verdict,
          findings: [
            {
              code: 'QC.SAMPLE_FINDING',
              severity: verdict === 'failed_major' ? 'major' : 'minor',
              item: 'sample',
            },
          ],
          photo_ref: null,
        },
      }),
    );

  /** An order placed, paid and routed; a second piece too when asked. */
  async function paidOrder(extra?: { posture: TravelPiece['stockPosture'] }) {
    const o = anOrder();
    const second = extra === undefined ? null : ref('piece');
    if (second !== null) {
      postures.set(second, extra?.posture ?? 'hub_held');
      const state = orders.get(o.order);
      if (state !== undefined) {
        orders.set(o.order, {
          ...state,
          allocations: [
            ...state.allocations,
            {
              allocationId: newUuidV7(clock),
              piece: second,
              reservation: ref('resv'),
              state: 'awaiting_confirmation',
            },
          ],
        });
      }
      const placed = OrderPlaced.read(o.placed);
      o.placed.payload = {
        ...o.placed.payload,
        lines: [
          ...placed.lines,
          {
            ...placed.lines[0],
            line_no: 2,
            piece_ref: second,
            unit_price_minor: '40000',
            line_total_minor: '40000',
          },
        ],
      };
    }
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.captured());
    const pieces = second === null ? [o.piece] : [o.piece, second];
    for (const one of pieces) {
      const state = orders.get(o.order);
      if (state !== undefined) {
        orders.set(o.order, {
          ...state,
          state: 'paid',
          allocations: state.allocations.map((a) =>
            a.piece === one ? { ...a, state: 'confirmed' } : a,
          ),
        });
      }
    }
    const paid = envelope(
      OrderPaid.create({
        aggregateId: o.order,
        context: context('system:order.recorder'),
        occurredAt: clock,
        payload: {
          payment_intent_ref: o.intent,
          capture_event_id: newUuidV7(clock),
          paid_at: rfc3339(clock),
          payable_minor: second === null ? '100000' : '140000',
          currency_code: 'INR',
          allocations: pieces.map((one, i) => ({
            allocation_id: newUuidV7(clock),
            line_no: i + 1,
            reservation_ref: ref('resv'),
            piece_ref: one,
          })),
        },
      }),
    );
    await orderFacts(deps()).handle(paid);
    return { ...o, second };
  }
  const delivery = (order: string, pieces: string[]) =>
    envelope(
      OrderDelivered.create({
        aggregateId: order,
        context: context('system:order.recorder'),
        occurredAt: clock,
        payload: {
          shipment_ref: toDisplayId('shipment', newId('shipment')),
          delivered_at: rfc3339(clock),
          evidence_ref: newUuidV7(clock),
          piece_refs: pieces,
          gross_minor: '100000',
          tax_minor: '0',
          net_minor: '100000',
          currency_code: 'INR',
        },
      }),
    );

  it('routes a hub-held piece to its inspection and walks it to the close of its return window', async () => {
    const o = await paidOrder();
    expect(commanded('startFulfilment')).toEqual([expect.objectContaining({ order: o.order })]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'awaiting',
      currentStep: 'await_quality_check',
    });
    const walk: [Envelope, string][] = [
      [piece('QCPassed', o.piece), 'await_packing'],
      [piece('ItemPacked', o.piece), 'await_dispatch'],
      [piece('ItemDispatched', o.piece), 'await_delivery'],
      [delivery(o.order, [o.piece]), 'await_return_window'],
    ];
    for (const [event, next] of walk) {
      clock = new Date(clock.getTime() + MINUTE);
      await send(event);
      expect((await sagaOf(o.order)).currentStep).toBe(next);
    }
    // A fact told again moves nothing, and is not recorded again (AH13).
    await send(piece('QCPassed', o.piece));
    expect((await sagaOf(o.order)).currentStep).toBe('await_return_window');
    expect((await stepsOf(o.order)).filter(([name]) => name === 'await_quality_check')).toEqual([
      ['await_quality_check', 'succeeded'],
    ]);
    await orderFacts(deps()).handle(
      envelope(
        OrderClosed.create({
          aggregateId: o.order,
          context: context('system:order.close_sweeper'),
          occurredAt: clock,
          payload: { delivered_at: rfc3339(clock), closed_at: rfc3339(clock) },
        }),
      ),
    );
    expect((await sagaOf(o.order)).status).toBe('completed');
  });

  it('starts a village piece at its maker, and passes the batch steps nobody reported at the hub', async () => {
    const o = anOrder();
    postures.set(o.piece, 'village_held');
    const p = await (async () => {
      await orderFacts(deps()).handle(o.placed);
      await paymentFacts(deps()).handle(o.captured());
      const paid = envelope(
        OrderPaid.create({
          aggregateId: o.order,
          context: context('system:order.recorder'),
          occurredAt: clock,
          payload: {
            payment_intent_ref: o.intent,
            capture_event_id: newUuidV7(clock),
            paid_at: rfc3339(clock),
            payable_minor: '100000',
            currency_code: 'INR',
            allocations: [
              {
                allocation_id: newUuidV7(clock),
                line_no: 1,
                reservation_ref: o.reservation,
                piece_ref: o.piece,
              },
            ],
          },
        }),
      );
      pieceTravelVillage(o.piece);
      await orderFacts(deps()).handle(paid);
      return o;
    })();
    expect((await sagaOf(p.order)).currentStep).toBe('await_artisan_confirmation');
    await send(
      envelope(
        PieceReadyReported.create({
          aggregateId: p.piece,
          context: context(ref('user')),
          occurredAt: clock,
          payload: {
            piece_ref: p.piece,
            artisan_ref: toDisplayId('artisan', newId('artisan')),
            cluster_ref: newUuidV7(),
            report_seq: 1,
            ready: true,
            reason_code: null,
            clock_offset_ms: null,
          },
        }),
      ),
    );
    expect((await sagaOf(p.order)).currentStep).toBe('await_batch_departure');
    await send(piece('ItemReceived', p.piece));
    expect((await sagaOf(p.order)).currentStep).toBe('await_reconciliation');
    const line = { line_ref: newUuidV7(), piece_ref: p.piece, line_kind: 'sold_piece' as const };
    const [, , batch] = hub();
    await batch?.handle(
      envelope(
        BatchReconciled.create({
          aggregateId: toDisplayId('batch', newId('batch')),
          context: context('system:logistics.reconciler'),
          occurredAt: clock,
          payload: {
            batch_ref: toDisplayId('batch', newId('batch')),
            cluster_ref: newUuidV7(),
            reconciled_at: rfc3339(clock),
            lines: [{ ...line, outcome: 'matched', settled: null }],
            unexpected_count: 0,
          },
        }),
      ),
    );
    expect((await sagaOf(p.order)).currentStep).toBe('await_quality_check');
    expect(
      (await stepsOf(p.order)).filter(
        ([name]) => name === 'await_batch_departure' || name === 'await_reconciliation',
      ),
    ).toEqual([
      ['await_batch_departure', 'skipped'],
      ['await_reconciliation', 'succeeded'],
    ]);
  });

  /** A village piece's order, paid and routed: at its maker unless the test moved it. */
  async function villageOrder(location?: TravelPiece['location']) {
    const o = anOrder();
    postures.set(o.piece, 'village_held');
    if (location !== undefined) locations.set(o.piece, location);
    await orderFacts(deps()).handle(o.placed);
    await paymentFacts(deps()).handle(o.captured());
    await orderFacts(deps()).handle(
      envelope(
        OrderPaid.create({
          aggregateId: o.order,
          context: context('system:order.recorder'),
          occurredAt: clock,
          payload: {
            payment_intent_ref: o.intent,
            capture_event_id: newUuidV7(clock),
            paid_at: rfc3339(clock),
            payable_minor: '100000',
            currency_code: 'INR',
            allocations: [
              {
                allocation_id: newUuidV7(clock),
                line_no: 1,
                reservation_ref: o.reservation,
                piece_ref: o.piece,
              },
            ],
          },
        }),
      ),
    );
    return o;
  }
  const readiness = (piece: string, ready: boolean) =>
    envelope(
      PieceReadyReported.create({
        aggregateId: piece,
        context: context(ref('user')),
        occurredAt: clock,
        payload: {
          piece_ref: piece,
          artisan_ref: toDisplayId('artisan', newId('artisan')),
          cluster_ref: newUuidV7(),
          report_seq: 1,
          ready,
          reason_code: ready ? null : 'READY.NOT_YET',
          clock_offset_ms: null,
        },
      }),
    );

  it('sends a village piece already at the hub straight to its inspection (AH12)', async () => {
    const o = await villageOrder('at_hub');
    expect((await sagaOf(o.order)).currentStep).toBe('await_quality_check');
  });

  it('waits for its maker on a report that the piece is not ready (AH14)', async () => {
    const o = await villageOrder();
    await send(readiness(o.piece, false));
    expect((await sagaOf(o.order)).currentStep).toBe('await_artisan_confirmation');
    expect((await stepsOf(o.order)).map(([name]) => name)).not.toContain(
      'await_artisan_confirmation',
    );
  });

  it('passes no piece that reconciliation found missing (AH15)', async () => {
    const o = await villageOrder();
    await send(readiness(o.piece, true));
    expect((await sagaOf(o.order)).currentStep).toBe('await_batch_departure');
    const [, , batch] = hub();
    await batch?.handle(
      envelope(
        BatchReconciled.create({
          aggregateId: toDisplayId('batch', newId('batch')),
          context: context('system:logistics.reconciler'),
          occurredAt: clock,
          payload: {
            batch_ref: toDisplayId('batch', newId('batch')),
            cluster_ref: newUuidV7(),
            reconciled_at: rfc3339(clock),
            lines: [
              {
                line_ref: newUuidV7(),
                piece_ref: o.piece,
                line_kind: 'sold_piece',
                outcome: 'missing',
                settled: null,
              },
            ],
            unexpected_count: 0,
          },
        }),
      ),
    );
    expect((await sagaOf(o.order)).currentStep).toBe('await_batch_departure');
  });

  it('closes the return window only for a piece delivered (AH21)', async () => {
    const o = await paidOrder({ posture: 'hub_held' });
    for (const kind of ['QCPassed', 'ItemPacked', 'ItemDispatched'] as const) {
      clock = new Date(clock.getTime() + MINUTE);
      await send(piece(kind, o.piece));
    }
    await send(delivery(o.order, [o.piece]));
    await orderFacts(deps()).handle(
      envelope(
        OrderClosed.create({
          aggregateId: o.order,
          context: context('system:order.close_sweeper'),
          occurredAt: clock,
          payload: { delivered_at: rfc3339(clock), closed_at: rfc3339(clock) },
        }),
      ),
    );
    const saga = await sagaOf(o.order);
    expect([saga.status, saga.currentStep]).toEqual(['awaiting', 'await_quality_check']);
    expect(
      (await stepsOf(o.order)).filter(([name]) => name === 'await_return_window'),
    ).toHaveLength(1);
  });

  it('waits where its slowest piece is', async () => {
    const o = await paidOrder({ posture: 'hub_held' });
    await send(piece('QCPassed', o.piece));
    expect((await sagaOf(o.order)).currentStep).toBe('await_quality_check');
    await send(piece('QCPassed', o.second ?? ''));
    expect((await sagaOf(o.order)).currentStep).toBe('await_packing');
  });

  it('refunds a one-piece order whose piece failed outright, cancels it, and leaves the credit to a person (F-03; 3.32)', async () => {
    const o = await paidOrder();
    calls = [];
    await send(failed(o.piece, 'failed_minor'));
    expect(calls).toEqual([]);
    await send(failed(o.piece, 'failed_major'));
    expect(calls.map(([name]) => name)).toEqual(['cancel', 'refund']);
    expect(commanded('cancel')).toEqual([
      expect.objectContaining({ reason: 'ORDER.QC_FULL_REFUND', refundOwed: true }),
    ]);
    expect(commanded('refund')).toEqual([
      expect.objectContaining({
        amountMinor: null,
        reasonCode: 'REFUND.QC_FAILED',
        key: `${o.order}:qc_failed:${o.piece}`,
      }),
    ]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'failed',
      statusReasonCode: 'FULFIL.QC_FAILED',
    });
    expect((await stepsOf(o.order)).slice(-3)).toEqual([
      ['find_sibling', 'failed'],
      ['offer_customer_choice', 'skipped'],
      ['refund_payment', 'succeeded'],
    ]);
    expect(await compensationsOf(o.order)).toEqual(
      expect.arrayContaining([
        ['refund_payment', 'succeeded', 'FULFIL.QC_FAILED'],
        ['issue_apology_credit', 'manual_required', 'FULFIL.QC_FAILED'],
        ['cancel_order', 'succeeded', 'FULFIL.QC_FAILED'],
      ]),
    );
  });

  it('refunds one failed piece of two for its own price, and the other goes on', async () => {
    const o = await paidOrder({ posture: 'hub_held' });
    calls = [];
    await send(failed(o.second ?? '', 'failed_major'));
    expect(commanded('releaseObject')).toEqual([
      expect.objectContaining({ piece: o.second, reason: 'ALLOC.QC_FAILED' }),
    ]);
    expect(commanded('refund')).toEqual([expect.objectContaining({ amountMinor: 40_000n })]);
    expect(await sagaOf(o.order)).toMatchObject({
      status: 'awaiting',
      currentStep: 'await_quality_check',
    });
    expect(await compensationsOf(o.order)).toContainEqual([
      'refund_proportional',
      'succeeded',
      'FULFIL.QC_FAILED',
    ]);
    await send(piece('QCPassed', o.piece));
    expect((await sagaOf(o.order)).currentStep).toBe('await_packing');
  });

  it.each(['startFulfilment', 'cancel', 'refund'])(
    'a failed %s leaves the saga as it was, and the event delivered again finishes it',
    async (name) => {
      const o = name === 'startFulfilment' ? anOrder() : await paidOrder();
      if (name === 'startFulfilment') {
        await orderFacts(deps()).handle(o.placed);
        await paymentFacts(deps()).handle(o.captured());
      }
      const event =
        name === 'startFulfilment'
          ? envelope(
              OrderPaid.create({
                aggregateId: o.order,
                context: context('system:order.recorder'),
                occurredAt: clock,
                payload: {
                  payment_intent_ref: o.intent,
                  capture_event_id: newUuidV7(clock),
                  paid_at: rfc3339(clock),
                  payable_minor: '100000',
                  currency_code: 'INR',
                  allocations: [
                    {
                      allocation_id: newUuidV7(clock),
                      line_no: 1,
                      reservation_ref: o.reservation,
                      piece_ref: o.piece,
                    },
                  ],
                },
              }),
            )
          : failed(o.piece, 'failed_major');
      const before = await sagaOf(o.order);
      failOnce = name;
      await expect(send(event)).rejects.toThrow(`injected failure: ${name}`);
      expect((await sagaOf(o.order)).updatedAt).toEqual(before.updatedAt);
      expect(await send(event)).toBe('handled');
      expect((await sagaOf(o.order)).updatedAt.getTime()).toBeGreaterThan(
        before.updatedAt.getTime(),
      );
    },
  );
});

/** A piece SVC-03 holds in its village. */
function pieceTravelVillage(piece: string) {
  postures.set(piece, 'village_held');
}
