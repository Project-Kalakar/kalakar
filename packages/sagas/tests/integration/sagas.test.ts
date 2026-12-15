import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, transaction, type Pool, type Tx } from '@kalakar/db';
import { mint, startPostgres, type TestPostgres } from '@kalakar/testing';
import { sagaStore, type Saga, type SagaStore } from '../../src/index.js';

// DM-18 §05's primitive, as ENG-05's and ENG-01's application roles see it. Every instant is a
// fixed one after payout.timing@1's start (1 August 2026 in India): nothing here waits for a clock.
let server: TestPostgres;
let payoutPool: Pool;
let orderPool: Pool;
const payouts: SagaStore = sagaStore('ENG-05');
const orders: SagaStore = sagaStore('ENG-01');

const T0 = new Date('2026-12-01T05:30:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
const person = () => mint('user').displayId;
const correlation = () => mint('req').displayId;
const payoutKey = () => `${mint('order').displayId}:${mint('piece').displayId}`;

const inPayout = <T>(work: (tx: Tx) => Promise<T>) =>
  transaction(payoutPool, { isolation: 'READ COMMITTED' }, work);

async function newPayoutSaga(minutes = 0, key = payoutKey()): Promise<Saga> {
  const { saga } = await inPayout((tx) =>
    payouts.start(tx, {
      type: 'artisan_payout',
      businessKey: key,
      correlationId: correlation(),
      isSynthetic: true,
      step: 'record_delivery_clock',
      at: at(minutes),
    }),
  );
  return saga;
}

beforeAll(async () => {
  server = await startPostgres(['DM-18']);
  payoutPool = createPool({
    ...server.connection('kalakar_eng_payout', 'kalakar_eng_payout_app'),
    max: 4,
  });
  orderPool = createPool(server.connection('kalakar_eng_order', 'kalakar_eng_order_app'));
}, 180_000);

afterAll(async () => {
  await Promise.all([payoutPool.end(), orderPool.end()]);
  await server.stop();
});

describe('start', () => {
  it('is born running at its first step, under the version in force at its start', async () => {
    const key = payoutKey();
    const saga = await newPayoutSaga(0, key);
    expect(saga).toMatchObject({
      engineId: 'ENG-05',
      sagaType: 'artisan_payout',
      businessKey: key,
      status: 'running',
      currentStep: 'record_delivery_clock',
      currentStepKind: 'forward',
      statusReasonCode: null,
      rule: { ruleSet: 'payout.timing', versionNo: 1 },
      isSynthetic: true,
      startedAt: T0,
      deadlineAt: null,
      endedAt: null,
    });
    const [row] = await server.asSuperuser(
      'kalakar_eng_payout',
      `SELECT 'saga_' || app.crockford(saga_id) AS ref FROM app.saga_instance WHERE saga_id = $1`,
      [saga.sagaId],
    );
    expect(row?.['ref']).toBe(saga.sagaRef);
  });

  it('gives the saga already started for that key, never a second one', async () => {
    const key = payoutKey();
    const first = await newPayoutSaga(0, key);
    const again = await inPayout((tx) =>
      payouts.start(tx, {
        type: 'artisan_payout',
        businessKey: key,
        correlationId: correlation(),
        isSynthetic: true,
        step: 'record_loss_clock',
        at: at(5),
      }),
    );
    expect(again).toEqual({ saga: first, started: false });
  });

  it('starts one saga when two deliveries of one event race', async () => {
    const key = payoutKey();
    const start = () =>
      inPayout((tx) =>
        payouts.start(tx, {
          type: 'artisan_payout',
          businessKey: key,
          correlationId: correlation(),
          isSynthetic: true,
          step: 'record_delivery_clock',
          at: T0,
        }),
      );
    const both = await Promise.all([start(), start()]);
    expect(both.map((one) => one.started).toSorted()).toEqual([false, true]);
    expect(both[0].saga.sagaId).toBe(both[1].saga.sagaId);
    const rows = await server.asSuperuser(
      'kalakar_eng_payout',
      'SELECT count(*)::int AS n FROM app.saga_instance WHERE business_key = $1',
      [key],
    );
    expect(rows[0]?.['n']).toBe(1);
  });

  it.each([
    [
      'a key of another owner',
      { businessKey: `${mint('artisan').displayId}:${mint('piece').displayId}` },
      'SAGA.BAD_KEY',
    ],
    ['an order without its piece', { businessKey: mint('order').displayId }, 'SAGA.BAD_KEY'],
    ['an unregistered kind', { type: 'consumer_order' }, 'SAGA.UNKNOWN_KIND'],
    ['an unregistered step', { step: 'pay_twice' }, 'SAGA.UNKNOWN_STEP'],
    ['a compensation as its first step', { step: 'hold_for_return' }, 'SAGA.STEP_KIND'],
    ['a correlation that is not a req_', { correlationId: 'trace-1' }, 'SAGA.BAD_CORRELATION'],
    ['an instant before any version', { at: new Date('2026-07-31T18:29:59.999Z') }, 'SAGA.NO_RULE'],
  ])('refuses %s', async (_what, change, code) => {
    await expect(
      inPayout((tx) =>
        payouts.start(tx, {
          type: 'artisan_payout',
          businessKey: payoutKey(),
          correlationId: correlation(),
          isSynthetic: false,
          step: 'record_delivery_clock',
          at: T0,
          ...change,
        }),
      ),
    ).rejects.toMatchObject({ code });
  });

  it('starts at the first instant of the version, and keeps a deadline after the start', async () => {
    const start = new Date('2026-07-31T18:30:00.000Z');
    const { saga } = await inPayout((tx) =>
      payouts.start(tx, {
        type: 'artisan_payout',
        businessKey: payoutKey(),
        correlationId: correlation(),
        isSynthetic: true,
        step: 'record_delivery_clock',
        at: start,
        deadlineAt: new Date('2026-08-08T05:30:00.000Z'),
      }),
    );
    expect(saga.startedAt).toEqual(start);
    expect(saga.deadlineAt).toEqual(new Date('2026-08-08T05:30:00.000Z'));
    await expect(
      inPayout((tx) =>
        payouts.start(tx, {
          type: 'artisan_payout',
          businessKey: payoutKey(),
          correlationId: correlation(),
          isSynthetic: true,
          step: 'record_delivery_clock',
          at: T0,
          deadlineAt: T0,
        }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.CLOCK' });
  });

  it("is the same primitive in another engine's database, in that engine's namespace", async () => {
    const order = mint('order').displayId;
    const { saga, started } = await transaction(orderPool, { isolation: 'READ COMMITTED' }, (tx) =>
      orders.start(tx, {
        type: 'consumer_order',
        businessKey: order,
        correlationId: correlation(),
        isSynthetic: true,
        step: 'await_payment',
        at: T0,
      }),
    );
    expect(started).toBe(true);
    expect(saga).toMatchObject({ engineId: 'ENG-01', rule: { ruleSet: 'fulfilment.policy' } });
    await expect(
      transaction(orderPool, { isolation: 'READ COMMITTED' }, (tx) =>
        orders.move(tx, saga, { status: 'failed', reason: 'PAYOUT.NOT_OURS', at: at(1) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_REASON' });
  });
});

describe('steps', () => {
  it('writes a step pending with its derived key, and resumes it with the same key', async () => {
    const saga = await newPayoutSaga();
    const first = await inPayout((tx) =>
      payouts.begin(tx, saga, 'record_delivery_clock', { request: { delivered_at: 'x' }, at: T0 }),
    );
    expect(first).toMatchObject({
      resumed: false,
      step: {
        stepSeq: 1,
        stepName: 'record_delivery_clock',
        attempt: 1,
        outcome: 'pending',
        idempotencyKey: `${saga.sagaRef}:record_delivery_clock:1`,
        request: { delivered_at: 'x' },
        startedAt: T0,
        endedAt: null,
      },
    });
    const resumed = await inPayout((tx) =>
      payouts.begin(tx, saga, 'record_delivery_clock', { request: { other: 1 }, at: at(1) }),
    );
    expect(resumed).toEqual({ resumed: true, step: first.step });
  });

  it('decides a step once, and says why when it did not succeed', async () => {
    const saga = await newPayoutSaga();
    const { step } = await inPayout((tx) =>
      payouts.begin(tx, saga, 'record_delivery_clock', { at: T0 }),
    );
    await expect(
      inPayout((tx) => payouts.decide(tx, step, { outcome: 'failed', at: at(1) })),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_REASON' });
    await expect(
      inPayout((tx) =>
        payouts.decide(tx, step, { outcome: 'succeeded', reason: 'PAYOUT.FINE', at: at(1) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_REASON' });
    await expect(
      inPayout((tx) => payouts.decide(tx, step, { outcome: 'pending', at: at(1) })),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_OUTCOME' });
    await expect(
      inPayout((tx) =>
        payouts.decide(tx, step, { outcome: 'succeeded', at: new Date(T0.getTime() - 1) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.CLOCK' });
    const decided = await inPayout((tx) =>
      payouts.decide(tx, step, { outcome: 'succeeded', response: { ok: true }, at: at(1) }),
    );
    expect(decided).toMatchObject({
      outcome: 'succeeded',
      reasonCode: null,
      response: { ok: true },
      endedAt: at(1),
    });
    await expect(
      inPayout((tx) => payouts.decide(tx, step, { outcome: 'failed', reason: 'X.Y', at: at(2) })),
    ).rejects.toMatchObject({ code: 'SAGA.STEP_DECIDED' });
  });

  it('retries a step that definitely failed as a new attempt with a new key, next in sequence', async () => {
    const saga = await newPayoutSaga();
    const one = await inPayout((tx) => payouts.begin(tx, saga, 'execute_transfer', { at: T0 }));
    await inPayout((tx) =>
      payouts.decide(tx, one.step, { outcome: 'failed', reason: 'RAIL.TIMEOUT', at: at(1) }),
    );
    const two = await inPayout((tx) => payouts.begin(tx, saga, 'execute_transfer', { at: at(2) }));
    expect(two).toMatchObject({
      resumed: false,
      step: {
        stepSeq: 2,
        attempt: 2,
        idempotencyKey: `${saga.sagaRef}:execute_transfer:2`,
      },
    });
    const all = await payouts.steps(payoutPool, saga.sagaId);
    expect(all.map((step) => [step.stepSeq, step.stepName, step.attempt, step.outcome])).toEqual([
      [1, 'execute_transfer', 1, 'failed'],
      [2, 'execute_transfer', 2, 'pending'],
    ]);
  });

  it('refuses a step its kind does not register', async () => {
    const saga = await newPayoutSaga();
    await expect(
      inPayout((tx) => payouts.begin(tx, saga, 'reserve_pieces', { at: T0 })),
    ).rejects.toMatchObject({ code: 'SAGA.UNKNOWN_STEP' });
  });
});

describe('moves', () => {
  it('waits, compensates with a reason, returns to its path, and ends with an end', async () => {
    const saga = await newPayoutSaga();
    const waiting = await inPayout((tx) =>
      payouts.move(tx, saga, { status: 'awaiting', step: 'schedule_payout', at: at(1) }),
    );
    expect(waiting).toMatchObject({ status: 'awaiting', currentStep: 'schedule_payout' });
    const held = await inPayout((tx) =>
      payouts.move(tx, waiting, {
        status: 'compensating',
        step: 'hold_for_return',
        reason: 'PAYOUT.RETURN_OPEN',
        at: at(2),
      }),
    );
    expect(held).toMatchObject({
      status: 'compensating',
      currentStepKind: 'compensation',
      statusReasonCode: 'PAYOUT.RETURN_OPEN',
    });
    const back = await inPayout((tx) =>
      payouts.move(tx, held, { status: 'running', step: 'check_reserve', at: at(3) }),
    );
    expect(back).toMatchObject({ status: 'running', statusReasonCode: null, endedAt: null });
    const done = await inPayout((tx) => payouts.move(tx, back, { status: 'completed', at: at(4) }));
    expect(done).toMatchObject({ status: 'completed', endedAt: at(4) });
    await expect(
      inPayout((tx) => payouts.move(tx, done, { status: 'failed', reason: 'PAYOUT.X', at: at(5) })),
    ).rejects.toMatchObject({ code: 'SAGA.TERMINAL' });
    await expect(
      inPayout((tx) => payouts.begin(tx, done, 'check_reserve', { at: at(5) })),
    ).rejects.toMatchObject({ code: 'SAGA.TERMINAL' });
  });

  it.each([
    [
      'compensating at a forward step',
      { status: 'compensating', reason: 'PAYOUT.X' },
      'SAGA.STEP_KIND',
    ],
    ['running at a compensation step', { step: 'raise_exception' }, 'SAGA.STEP_KIND'],
    ['failing with no reason', { status: 'failed' }, 'SAGA.BAD_REASON'],
    ['failing in the wrong namespace', { status: 'failed', reason: 'FULFIL.X' }, 'SAGA.BAD_REASON'],
    ['a reason while running', { step: 'check_reserve', reason: 'PAYOUT.X' }, 'SAGA.BAD_REASON'],
    ['an unregistered step', { step: 'pay_twice' }, 'SAGA.UNKNOWN_STEP'],
    [
      'a move before its start',
      { status: 'awaiting', at: new Date(T0.getTime() - 1) },
      'SAGA.CLOCK',
    ],
    ['a deadline at its start', { deadlineAt: T0 }, 'SAGA.CLOCK'],
  ] as const)('refuses %s', async (_what, change, code) => {
    const saga = await newPayoutSaga();
    await expect(
      inPayout((tx) => payouts.move(tx, saga, { at: at(1), ...change })),
    ).rejects.toMatchObject({ code });
  });

  it('refuses an edge the machine does not have', async () => {
    const saga = await newPayoutSaga();
    const held = await inPayout((tx) =>
      payouts.move(tx, saga, {
        status: 'compensating',
        step: 'raise_exception',
        reason: 'PAYOUT.TRANSFER_FAILED',
        at: at(1),
      }),
    );
    await expect(
      inPayout((tx) =>
        payouts.move(tx, held, { status: 'awaiting', step: 'check_reserve', at: at(2) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.TRANSITION' });
  });

  it('refuses a move from a saga that has moved since it was read', async () => {
    const saga = await newPayoutSaga();
    await inPayout((tx) =>
      payouts.move(tx, saga, { status: 'awaiting', step: 'schedule_payout', at: at(1) }),
    );
    await expect(
      inPayout((tx) =>
        payouts.move(tx, saga, { status: 'awaiting', step: 'check_reserve', at: at(2) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.MOVED' });
  });

  it('keeps the deadline unless the move gives another, and clears it only when told', async () => {
    const deadline = at(60 * 24 * 7);
    const saga = await newPayoutSaga();
    const set = await inPayout((tx) =>
      payouts.move(tx, saga, { step: 'schedule_payout', deadlineAt: deadline, at: at(1) }),
    );
    const kept = await inPayout((tx) => payouts.move(tx, set, { status: 'awaiting', at: at(2) }));
    expect(kept.deadlineAt).toEqual(deadline);
    const cleared = await inPayout((tx) => payouts.move(tx, kept, { deadlineAt: null, at: at(3) }));
    expect(cleared.deadlineAt).toBeNull();
  });
});

describe('compensations and the exception queue', () => {
  it('queues a manual one until a person resolves it, once', async () => {
    const saga = await newPayoutSaga();
    const { step } = await inPayout((tx) => payouts.begin(tx, saga, 'check_reserve', { at: T0 }));
    const exception = await inPayout((tx) =>
      payouts.compensate(tx, saga, {
        forStepSeq: step.stepSeq,
        action: 'alert_reserve_short',
        reason: 'PAYOUT.RESERVE_SHORT',
        outcome: 'manual_required',
        actor: 'system:eng_payout.scheduler',
        at: at(1),
      }),
    );
    const queue = await payouts.exceptions(payoutPool);
    expect(queue).toContainEqual(
      expect.objectContaining({
        compensationId: exception.compensationId,
        sagaRef: saga.sagaRef,
        businessKey: saga.businessKey,
        action: 'alert_reserve_short',
        reasonCode: 'PAYOUT.RESERVE_SHORT',
        recordedAt: at(1),
      }),
    );
    const resolver = person();
    await expect(
      inPayout((tx) =>
        payouts.resolve(tx, saga, {
          compensationId: exception.compensationId,
          outcome: 'succeeded',
          reason: 'PAYOUT.RESERVE_TOPPED_UP',
          actor: 'system:eng_payout.scheduler',
          at: at(2),
        }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_ACTOR' });
    const resolution = await inPayout((tx) =>
      payouts.resolve(tx, saga, {
        compensationId: exception.compensationId,
        outcome: 'succeeded',
        reason: 'PAYOUT.RESERVE_TOPPED_UP',
        actor: resolver,
        at: at(2),
      }),
    );
    expect(resolution).toMatchObject({
      resolves: exception.compensationId,
      action: 'alert_reserve_short',
      forStepSeq: step.stepSeq,
      actor: resolver,
      outcome: 'succeeded',
    });
    expect((await payouts.exceptions(payoutPool)).map((one) => one.compensationId)).not.toContain(
      exception.compensationId,
    );
    await expect(
      inPayout((tx) =>
        payouts.resolve(tx, saga, {
          compensationId: exception.compensationId,
          outcome: 'failed',
          reason: 'PAYOUT.AGAIN',
          actor: person(),
          at: at(3),
        }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.ALREADY_RESOLVED' });
  });

  it.each([
    ['an action its kind does not register', { action: 'refund_buyer' }, 'SAGA.UNKNOWN_ACTION'],
    ["another engine's principal", { actor: 'system:eng_order.qc_resolver' }, 'SAGA.BAD_ACTOR'],
    ['a step that is not there', { forStepSeq: 9 }, 'SAGA.NO_SUCH_STEP'],
    ['a reason with no namespace', { reason: 'SHORT' }, 'SAGA.BAD_REASON'],
  ])('refuses %s', async (_what, change, code) => {
    const saga = await newPayoutSaga();
    await inPayout((tx) => payouts.begin(tx, saga, 'check_reserve', { at: T0 }));
    await expect(
      inPayout((tx) =>
        payouts.compensate(tx, saga, {
          forStepSeq: 1,
          action: 'alert_reserve_short',
          reason: 'PAYOUT.RESERVE_SHORT',
          outcome: 'manual_required',
          actor: 'system:eng_payout.scheduler',
          at: at(1),
          ...change,
        }),
      ),
    ).rejects.toMatchObject({ code });
  });

  it('resolves only an open manual exception of the same saga', async () => {
    const saga = await newPayoutSaga();
    const other = await newPayoutSaga();
    await inPayout((tx) => payouts.begin(tx, saga, 'execute_transfer', { at: T0 }));
    const done = await inPayout((tx) =>
      payouts.compensate(tx, saga, {
        forStepSeq: 1,
        action: 'retry_transfer',
        reason: 'RAIL.TIMEOUT',
        outcome: 'succeeded',
        actor: 'system:eng_payout.scheduler',
        at: at(1),
      }),
    );
    const resolve = (target: Saga, compensationId: string) =>
      inPayout((tx) =>
        payouts.resolve(tx, target, {
          compensationId,
          outcome: 'succeeded',
          reason: 'PAYOUT.DONE',
          actor: person(),
          at: at(2),
        }),
      );
    await expect(resolve(saga, done.compensationId)).rejects.toMatchObject({
      code: 'SAGA.NOT_AN_EXCEPTION',
    });
    await expect(resolve(other, done.compensationId)).rejects.toMatchObject({
      code: 'SAGA.NOT_AN_EXCEPTION',
    });
  });
});

describe('reads', () => {
  it('finds a saga by its reference and by its key', async () => {
    const saga = await newPayoutSaga();
    expect(await payouts.byRef(payoutPool, saga.sagaRef)).toEqual(saga);
    expect(await payouts.byKey(payoutPool, 'artisan_payout', saga.businessKey)).toEqual(saga);
    expect(await payouts.byRef(payoutPool, `saga_${'0'.repeat(26)}`)).toBeUndefined();
  });

  it('lists open sagas whose deadline falls in a window, earliest first', async () => {
    // A window of its own, far from every other test's deadlines.
    const base = new Date('2027-03-01T05:30:00.000Z');
    const hours = (n: number) => new Date(base.getTime() + n * 3_600_000);
    const late = await newPayoutSaga();
    const soon = await newPayoutSaga();
    const after = await newPayoutSaga();
    const ended = await newPayoutSaga();
    await inPayout(async (tx) => {
      await payouts.move(tx, late, { deadlineAt: hours(47), at: at(1) });
      await payouts.move(tx, soon, { deadlineAt: hours(1), at: at(1) });
      await payouts.move(tx, after, { deadlineAt: hours(49), at: at(1) });
      const moved = await payouts.move(tx, ended, { deadlineAt: hours(2), at: at(1) });
      await payouts.move(tx, moved, { status: 'completed', at: at(2) });
    });
    const due = await payouts.dueWithin(payoutPool, 'artisan_payout', base, hours(48));
    expect(due.map((one) => one.sagaId)).toEqual([soon.sagaId, late.sagaId]);
  });
});

describe('what fault batch W found', () => {
  it('gives the saga already started even when the start itself would now be refused', async () => {
    const saga = await newPayoutSaga();
    const again = await inPayout((tx) =>
      payouts.start(tx, {
        type: 'artisan_payout',
        businessKey: saga.businessKey,
        correlationId: 'not-a-req',
        isSynthetic: true,
        step: 'hold_for_return',
        at: new Date('2026-07-01T00:00:00.000Z'),
      }),
    );
    expect(again).toEqual({ saga, started: false });
  });

  it('refuses a stale saga after a move that changed only its deadline', async () => {
    const saga = await newPayoutSaga();
    await inPayout((tx) => payouts.move(tx, saga, { deadlineAt: at(60), at: at(1) }));
    await expect(
      inPayout((tx) => payouts.move(tx, saga, { deadlineAt: at(90), at: at(2) })),
    ).rejects.toMatchObject({ code: 'SAGA.MOVED' });
  });

  it('refuses a saga waiting at a compensation step', async () => {
    const saga = await newPayoutSaga();
    await expect(
      inPayout((tx) =>
        payouts.move(tx, saga, { status: 'awaiting', step: 'raise_exception', at: at(1) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.STEP_KIND' });
  });

  it('asks a new status for its own reason, never the one before', async () => {
    const saga = await newPayoutSaga();
    const held = await inPayout((tx) =>
      payouts.move(tx, saga, {
        status: 'compensating',
        step: 'hold_for_return',
        reason: 'PAYOUT.RETURN_OPEN',
        at: at(1),
      }),
    );
    await expect(
      inPayout((tx) => payouts.move(tx, held, { status: 'failed', at: at(2) })),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_REASON' });
    const moved = await inPayout((tx) =>
      payouts.move(tx, held, { step: 'raise_exception', at: at(3) }),
    );
    expect(moved.statusReasonCode).toBe('PAYOUT.RETURN_OPEN');
  });

  it('resumes the latest attempt and numbers the next after it', async () => {
    const saga = await newPayoutSaga();
    for (const minutes of [0, 2]) {
      const { step } = await inPayout((tx) =>
        payouts.begin(tx, saga, 'execute_transfer', { at: at(minutes) }),
      );
      await inPayout((tx) =>
        payouts.decide(tx, step, {
          outcome: 'failed',
          reason: 'RAIL.TIMEOUT',
          at: at(minutes + 1),
        }),
      );
    }
    const third = await inPayout((tx) =>
      payouts.begin(tx, saga, 'execute_transfer', { at: at(4) }),
    );
    expect(third).toMatchObject({ resumed: false, step: { attempt: 3, stepSeq: 3 } });
    const resumed = await inPayout((tx) =>
      payouts.begin(tx, saga, 'execute_transfer', { at: at(5) }),
    );
    expect(resumed).toEqual({ resumed: true, step: third.step });
  });

  it('refuses a failure whose reason is not a code', async () => {
    const saga = await newPayoutSaga();
    const { step } = await inPayout((tx) =>
      payouts.begin(tx, saga, 'execute_transfer', { at: T0 }),
    );
    await expect(
      inPayout((tx) =>
        payouts.decide(tx, step, { outcome: 'failed', reason: 'timed out', at: at(1) }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.BAD_REASON' });
  });

  it("refuses to resolve one saga's open exception through another", async () => {
    const saga = await newPayoutSaga();
    const other = await newPayoutSaga();
    await inPayout((tx) => payouts.begin(tx, saga, 'check_reserve', { at: T0 }));
    const exception = await inPayout((tx) =>
      payouts.compensate(tx, saga, {
        forStepSeq: 1,
        action: 'alert_reserve_short',
        reason: 'PAYOUT.RESERVE_SHORT',
        outcome: 'manual_required',
        actor: 'system:eng_payout.scheduler',
        at: at(1),
      }),
    );
    await expect(
      inPayout((tx) =>
        payouts.resolve(tx, other, {
          compensationId: exception.compensationId,
          outcome: 'succeeded',
          reason: 'PAYOUT.DONE',
          actor: person(),
          at: at(2),
        }),
      ),
    ).rejects.toMatchObject({ code: 'SAGA.NOT_AN_EXCEPTION' });
  });

  it("leaves out a deadline at the window's end", async () => {
    const base = new Date('2027-04-01T05:30:00.000Z');
    const saga = await newPayoutSaga();
    await inPayout((tx) =>
      payouts.move(tx, saga, { deadlineAt: new Date(base.getTime() + 3_600_000), at: at(1) }),
    );
    const at1h = new Date(base.getTime() + 3_600_000);
    expect(await payouts.dueWithin(payoutPool, 'artisan_payout', base, at1h)).toEqual([]);
    expect(
      (
        await payouts.dueWithin(payoutPool, 'artisan_payout', base, new Date(at1h.getTime() + 1))
      ).map((one) => one.sagaId),
    ).toEqual([saga.sagaId]);
  });

  it('reads a saga as it is now under a lock, and nothing for an unknown one', async () => {
    const saga = await newPayoutSaga();
    const moved = await inPayout((tx) =>
      payouts.move(tx, saga, { status: 'awaiting', step: 'schedule_payout', at: at(1) }),
    );
    expect(await inPayout((tx) => payouts.lock(tx, saga.sagaId))).toEqual(moved);
    expect(await inPayout((tx) => payouts.lock(tx, mint('saga').id))).toBeUndefined();
  });
});
