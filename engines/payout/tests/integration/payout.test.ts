import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import {
  OrderDelivered,
  PayoutFailed,
  PayoutReleased,
  PayoutScheduled,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { sagaStore, type Saga } from '@kalakar/sagas';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { PayoutEngineDeps } from '../../src/application/deps.js';
import { payoutEngine, releaseRun } from '../../src/application/due.js';
import { deliveries, payouts } from '../../src/application/watch.js';

// ENG-05 watching the ledger's payouts (tasks 2.43, 2.44; DM-18 §10). Every order, piece, maker
// and amount is invented (§B14); every instant is set by the test, never read from a clock.
const sagas = sagaStore('ENG-05');
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-01T09:30:00.000Z');
const alarms: [string, Readonly<Record<string, string | number>>][] = [];
let denied: Permission | undefined;

const ref = (prefix: 'user' | 'req' | 'order' | 'piece' | 'artisan' | 'po' | 'shipment') =>
  toDisplayId(prefix, newId(prefix));
const person = (): Caller => ({
  actor: ref('user'),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: ref('req'),
});
const founder = person();
/** Not a test account. */
const real = person();

const access: AccessContract = {
  evaluate: ({ caller, permission }) =>
    Promise.resolve(
      permission === denied
        ? { kind: 'deny', reason: 'ACCESS.NOT_HELD' }
        : {
            kind: 'permit',
            authority: {
              context: {
                actor: caller.actor,
                correlationId: caller.correlationId,
                isSynthetic: caller.actor !== real.actor,
              },
              permissionUsed: permission,
              granted: { via: 'direct_grant' },
              elevation: { kind: 'none' },
            },
          },
    ),
};

const deps = (over: Partial<PayoutEngineDeps> = {}): PayoutEngineDeps => ({
  pool,
  access: () => access,
  production: false,
  alarm: (event, fields) => {
    alarms.push([event, fields]);
  },
  now: () => clock,
  ...over,
});

const envelope = (draft: EnvelopeDraft): Envelope => ({ ...draft, recorded_at: rfc3339(clock) });
const context = (synthetic = true, actor: string = founder.actor) => ({
  actor,
  correlationId: ref('req'),
  isSynthetic: synthetic,
});

const delivered = (
  order: string,
  pieces: readonly string[],
  at: Date,
  synthetic = true,
): Envelope =>
  envelope(
    OrderDelivered.create({
      aggregateId: order,
      context: context(synthetic),
      payload: {
        shipment_ref: ref('shipment'),
        delivered_at: rfc3339(at),
        evidence_ref: newUuidV7(),
        piece_refs: [...pieces],
        gross_minor: '300000',
        tax_minor: '14286',
        net_minor: '285714',
        currency_code: 'INR',
      },
    }),
  );

interface One {
  readonly order: string;
  readonly piece: string;
  readonly artisan: string;
  readonly payout: string;
}
const one = (): One => ({
  order: ref('order'),
  piece: ref('piece'),
  artisan: ref('artisan'),
  payout: ref('po'),
});
const whose = (it: One) => ({
  artisan_ref: it.artisan,
  piece_ref: it.piece,
  order_ref: it.order,
  currency_code: 'INR' as const,
});
const scheduled = (it: One, dueOn: string) =>
  envelope(
    PayoutScheduled.create({
      aggregateId: it.payout,
      context: context(),
      payload: { ...whose(it), amount_minor: '120000', due_on: dueOn },
    }),
  );
const released = (it: One, actor: string = founder.actor) =>
  envelope(
    PayoutReleased.create({
      aggregateId: it.payout,
      context: context(true, actor),
      payload: {
        ...whose(it),
        gross_minor: '120000',
        advance_netted_minor: '0',
        net_minor: '120000',
        released_at: rfc3339(clock),
      },
    }),
  );
const failed = (it: One, attempt = 1) =>
  envelope(
    PayoutFailed.create({
      aggregateId: it.payout,
      context: context(),
      payload: {
        ...whose(it),
        amount_minor: '120000',
        attempt_no: attempt,
        failure_class: 'bad_beneficiary',
      },
    }),
  );

const sagaOf = async (it: One): Promise<Saga> => {
  const saga = await sagas.byKey(pool, 'artisan_payout', `${it.order}:${it.piece}`);
  if (saga === undefined) throw new Error('no saga');
  return saga;
};
const stepsOf = async (it: One) =>
  (await sagas.steps(pool, (await sagaOf(it)).sagaId)).map((step) => [
    step.stepName,
    step.attempt,
    step.outcome,
    step.reasonCode,
  ]);
const exceptionsOf = async (it: One) =>
  (await sagas.exceptions(pool)).filter(
    (exception) => exception.businessKey === `${it.order}:${it.piece}`,
  );
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : error;
  }
  return 'no refusal';
};

/** Delivered on India's 1 December at 15:00: due on 8 December at 11:00 in India. */
const DELIVERED = new Date('2026-12-01T09:30:00.000Z');
const DUE_ON = '2026-12-08';
const DUE_AT = new Date('2026-12-08T05:30:00.000Z');

/** A piece delivered and its payout scheduled by the ledger, as a run of the relay would. */
async function upToSchedule(it: One = one()): Promise<One> {
  clock = new Date(DELIVERED.getTime() + 60_000);
  await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
  await payouts(deps()).handle(scheduled(it, DUE_ON));
  return it;
}

beforeAll(async () => {
  server = await startPostgres(['DM-18']);
  pool = createPool({
    ...server.connection('kalakar_eng_payout', 'kalakar_eng_payout_app'),
    max: 4,
  });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

describe('one late payout, alone in the database (fault batch W)', () => {
  it('is not late at its due time, and raises the alarm, alone, after it', async () => {
    const it = one();
    // Delivered on India's 1 November: due on the 8th at 11:00 in India.
    const delivered1 = new Date('2026-11-01T06:00:00.000Z');
    const due = new Date('2026-11-08T05:30:00.000Z');
    clock = new Date(delivered1.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], delivered1));
    await payouts(deps()).handle(scheduled(it, '2026-11-08'));
    alarms.length = 0;
    clock = due;
    await releaseRun(deps());
    expect((await sagaOf(it)).currentStep).toBe('await_transfer_outcome');
    expect(alarms).toEqual([]);
    clock = new Date(due.getTime() + 3_600_000);
    await releaseRun(deps());
    expect(alarms).toEqual([['payout.overdue', { count: 1 }]]);
    await payouts(deps()).handle(released(it));
    expect((await sagaOf(it)).status).toBe('completed');
  });
});

describe('a delivery starts the clock (2.43)', () => {
  it("starts one saga per piece, at the delivered instant, awaiting the ledger's schedule", async () => {
    const order = ref('order');
    const pieces = [ref('piece'), ref('piece')];
    clock = new Date(DELIVERED.getTime() + 5 * 60_000);
    const event = delivered(order, pieces, DELIVERED);
    expect(await deliveries(deps()).handle(event)).toBe('handled');
    for (const piece of pieces) {
      const it = { order, piece, artisan: '', payout: '' };
      expect(await sagaOf(it)).toMatchObject({
        status: 'awaiting',
        currentStep: 'schedule_payout',
        startedAt: DELIVERED,
        deadlineAt: DUE_AT,
        rule: { ruleSet: 'payout.timing', versionNo: 1 },
        isSynthetic: true,
        correlationId: event.correlation_id,
      });
      expect(await stepsOf(it)).toEqual([
        ['record_delivery_clock', 1, 'succeeded', null],
        ['schedule_payout', 1, 'pending', null],
      ]);
      const [clockStep] = await sagas.steps(pool, (await sagaOf(it)).sagaId);
      expect(clockStep?.response).toEqual({
        delivered_at: rfc3339(DELIVERED),
        due_on: DUE_ON,
        due_at: rfc3339(DUE_AT),
      });
    }
    expect(await deliveries(deps()).handle(event)).toBe('duplicate');
  });

  it('starts nothing again when another event tells of the same piece of the same order', async () => {
    const it = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
    const before = await stepsOf(it);
    await deliveries(deps()).handle(
      delivered(it.order, [it.piece], new Date(DELIVERED.getTime() + 3_600_000)),
    );
    expect(await stepsOf(it)).toEqual(before);
    expect((await sagaOf(it)).deadlineAt).toEqual(DUE_AT);
  });

  it('in production, starts nothing for a test event, as the ledger posts nothing for one', async () => {
    const it = one();
    await deliveries(deps({ production: true })).handle(delivered(it.order, [it.piece], DELIVERED));
    expect(await sagas.byKey(pool, 'artisan_payout', `${it.order}:${it.piece}`)).toBeUndefined();
  });

  it("starts a real delivery's saga as real", async () => {
    const it = one();
    await deliveries(deps({ production: true })).handle(
      delivered(it.order, [it.piece], DELIVERED, false),
    );
    expect((await sagaOf(it)).isSynthetic).toBe(false);
  });
});

describe("the ledger's schedule (2.43)", () => {
  it('decides the schedule and waits for the return window to close', async () => {
    const it = await upToSchedule();
    expect(await sagaOf(it)).toMatchObject({
      status: 'awaiting',
      currentStep: 'check_return_window',
      deadlineAt: DUE_AT,
    });
    expect(await stepsOf(it)).toEqual([
      ['record_delivery_clock', 1, 'succeeded', null],
      ['schedule_payout', 1, 'succeeded', null],
      ['check_return_window', 1, 'pending', null],
    ]);
    const [, schedule] = await sagas.steps(pool, (await sagaOf(it)).sagaId);
    expect(schedule?.response).toEqual({ payout: it.payout, due_on: DUE_ON });
    expect(await exceptionsOf(it)).toEqual([]);
  });

  it('puts a schedule later than the seven-day promise in the exception queue', async () => {
    const it = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
    await payouts(deps()).handle(scheduled(it, '2026-12-09'));
    expect(await exceptionsOf(it)).toEqual([
      expect.objectContaining({ action: 'raise_exception', reasonCode: 'PAYOUT.LATE_SCHEDULE' }),
    ]);
    // The promise stands: the saga is due when the maker was promised, not when the ledger said.
    expect(await sagaOf(it)).toMatchObject({
      currentStep: 'check_return_window',
      deadlineAt: DUE_AT,
    });
  });

  it('accepts a schedule earlier than the promise', async () => {
    const it = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
    await payouts(deps()).handle(scheduled(it, '2026-12-07'));
    expect(await exceptionsOf(it)).toEqual([]);
  });

  it('is delivered again when the schedule arrives before the delivery', async () => {
    const it = one();
    const early = scheduled(it, DUE_ON);
    expect(await codeOf(payouts(deps()).handle(early))).toBe('PAYOUT.NO_SAGA');
    const { rowCount } = await pool.query('SELECT 1 FROM app.processed_event WHERE event_id = $1', [
      early.event_id,
    ]);
    expect(rowCount).toBe(0);
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
    expect(await payouts(deps()).handle(early)).toBe('handled');
    expect((await sagaOf(it)).currentStep).toBe('check_return_window');
  });

  it('changes nothing when the same schedule is told twice under two events', async () => {
    const it = await upToSchedule();
    const before = await stepsOf(it);
    await payouts(deps()).handle(scheduled(it, DUE_ON));
    expect(await stepsOf(it)).toEqual(before);
  });
});

describe('the hourly run (2.43, 2.44)', () => {
  it('closes the window at the due time, and not before', async () => {
    const it = await upToSchedule();
    clock = new Date(DUE_AT.getTime() - 1);
    await releaseRun(deps());
    expect((await sagaOf(it)).currentStep).toBe('check_return_window');
    clock = DUE_AT;
    await releaseRun(deps());
    expect(await sagaOf(it)).toMatchObject({
      status: 'awaiting',
      currentStep: 'await_transfer_outcome',
      deadlineAt: DUE_AT,
    });
    expect(await stepsOf(it)).toEqual([
      ['record_delivery_clock', 1, 'succeeded', null],
      ['schedule_payout', 1, 'succeeded', null],
      ['check_return_window', 1, 'succeeded', null],
      ['await_transfer_outcome', 1, 'pending', null],
    ]);
    const before = await stepsOf(it);
    await releaseRun(deps());
    expect(await stepsOf(it)).toEqual(before);
  });

  it('closes each window once when two runs go at the same time', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    alarms.length = 0;
    await Promise.all([releaseRun(deps()), releaseRun(deps())]);
    expect(alarms.filter(([event]) => event === 'payout.window_not_closed')).toEqual([]);
    expect(await stepsOf(it)).toEqual([
      ['record_delivery_clock', 1, 'succeeded', null],
      ['schedule_payout', 1, 'succeeded', null],
      ['check_return_window', 1, 'succeeded', null],
      ['await_transfer_outcome', 1, 'pending', null],
    ]);
  });

  it('raises an alarm for each hour a payout is past its due time and unpaid', async () => {
    const it = await upToSchedule();
    clock = new Date(DUE_AT.getTime() + 2 * 3_600_000);
    alarms.length = 0;
    await releaseRun(deps());
    const overdue = alarms.find(([event]) => event === 'payout.overdue');
    expect(overdue?.[1]['count']).toBeGreaterThanOrEqual(1);
    await payouts(deps()).handle(released(it));
    expect((await sagaOf(it)).status).toBe('completed');
  });

  it('raises no alarm when nothing is overdue', async () => {
    // Every earlier test's payouts end before this instant or are paid; a fresh one is not due.
    await upToSchedule();
    clock = new Date(DELIVERED.getTime() + 2 * 60_000);
    alarms.length = 0;
    await releaseRun(deps());
    expect(alarms.filter(([event]) => event === 'payout.overdue')).toEqual([]);
  });
});

describe('the outcome (2.43)', () => {
  it('completes when the ledger has paid', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 600_000);
    expect(await payouts(deps()).handle(released(it))).toBe('handled');
    expect(await sagaOf(it)).toMatchObject({ status: 'completed', endedAt: clock });
    const steps = await sagas.steps(pool, (await sagaOf(it)).sagaId);
    expect(steps.at(-1)).toMatchObject({
      stepName: 'await_transfer_outcome',
      outcome: 'succeeded',
      response: { payout: it.payout, net_minor: '120000' },
    });
    expect(await payouts(deps()).handle(released(it))).toBe('handled');
    expect((await sagaOf(it)).status).toBe('completed');
  });

  it('closes the window itself when the maker is paid early on the due day', async () => {
    const it = await upToSchedule();
    clock = new Date('2026-12-08T04:30:00.000Z');
    await payouts(deps()).handle(released(it));
    expect(await stepsOf(it)).toEqual([
      ['record_delivery_clock', 1, 'succeeded', null],
      ['schedule_payout', 1, 'succeeded', null],
      ['check_return_window', 1, 'succeeded', null],
      ['await_transfer_outcome', 1, 'succeeded', null],
    ]);
    expect((await sagaOf(it)).status).toBe('completed');
  });

  it('sends a failure to a person, and the payment that follows resolves it', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 60_000);
    await payouts(deps()).handle(failed(it));
    expect(await sagaOf(it)).toMatchObject({
      status: 'compensating',
      currentStep: 'retry_transfer',
      statusReasonCode: 'PAYOUT.TRANSFER_FAILED',
    });
    expect(await exceptionsOf(it)).toEqual([
      expect.objectContaining({ action: 'retry_transfer', reasonCode: 'PAYOUT.BAD_BENEFICIARY' }),
    ]);
    clock = new Date(DUE_AT.getTime() + 3_600_000);
    const payer = ref('user');
    await payouts(deps()).handle(released(it, payer));
    expect(await stepsOf(it)).toEqual([
      ['record_delivery_clock', 1, 'succeeded', null],
      ['schedule_payout', 1, 'succeeded', null],
      ['check_return_window', 1, 'succeeded', null],
      ['await_transfer_outcome', 1, 'failed', 'PAYOUT.BAD_BENEFICIARY'],
      ['await_transfer_outcome', 2, 'succeeded', null],
    ]);
    expect(await sagaOf(it)).toMatchObject({ status: 'completed', statusReasonCode: null });
    expect(await exceptionsOf(it)).toEqual([]);
    const [resolution] = await server.asSuperuser(
      'kalakar_eng_payout',
      `SELECT actor, outcome FROM app.compensation_log
        WHERE saga_id = $1 AND resolves_compensation_id IS NOT NULL`,
      [(await sagaOf(it)).sagaId],
    );
    expect(resolution).toEqual({ actor: payer, outcome: 'succeeded' });
  });

  it('keeps one exception open per failure, each resolved by the payment', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 60_000);
    await payouts(deps()).handle(failed(it, 1));
    clock = new Date(DUE_AT.getTime() + 120_000);
    await payouts(deps()).handle(failed(it, 2));
    expect(await exceptionsOf(it)).toHaveLength(2);
    expect((await stepsOf(it)).slice(3)).toEqual([
      ['await_transfer_outcome', 1, 'failed', 'PAYOUT.BAD_BENEFICIARY'],
      ['await_transfer_outcome', 2, 'failed', 'PAYOUT.BAD_BENEFICIARY'],
    ]);
    clock = new Date(DUE_AT.getTime() + 180_000);
    await payouts(deps()).handle(released(it));
    expect(await exceptionsOf(it)).toEqual([]);
    expect((await sagaOf(it)).status).toBe('completed');
  });

  it("resolves only its own saga's failures, whoever else is waiting", async () => {
    const waiting = await upToSchedule();
    const paid = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 60_000);
    await payouts(deps()).handle(failed(waiting));
    await payouts(deps()).handle(failed(paid));
    clock = new Date(DUE_AT.getTime() + 120_000);
    await payouts(deps()).handle(released(paid));
    expect((await sagaOf(paid)).status).toBe('completed');
    expect(await exceptionsOf(paid)).toEqual([]);
    expect(await exceptionsOf(waiting)).toHaveLength(1);
  });

  it('leaves the exception for a person when no person recorded the payment', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 60_000);
    await payouts(deps()).handle(failed(it));
    clock = new Date(DUE_AT.getTime() + 120_000);
    await payouts(deps()).handle(released(it, 'system:ledger.recorder'));
    expect((await sagaOf(it)).status).toBe('completed');
    expect(await exceptionsOf(it)).toHaveLength(1);
  });
});

describe('payouts due within 48 hours (2.44)', () => {
  it('lists what is due in the next 48 hours and what is overdue, soonest first', async () => {
    const soon = await upToSchedule();
    const later = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    // Delivered on India's 4 December: due on the 11th, beyond 48 hours of the 7th.
    await deliveries(deps()).handle(
      delivered(later.order, [later.piece], new Date('2026-12-04T06:00:00.000Z')),
    );
    clock = new Date('2026-12-07T06:00:00.000Z');
    const due = await payoutEngine(deps()).dueSoon(founder);
    const mine = due.filter((view) => view.piece === soon.piece || view.piece === later.piece);
    expect(mine).toEqual([
      {
        saga: (await sagaOf(soon)).sagaRef,
        order: soon.order,
        piece: soon.piece,
        status: 'awaiting',
        step: 'check_return_window',
        dueAt: DUE_AT,
        overdue: false,
        reason: null,
        openExceptions: 0,
      },
    ]);
    const times = due.map((view) => view.dueAt.getTime());
    expect(times).toEqual(times.toSorted((a, b) => a - b));
    clock = new Date(DUE_AT.getTime() + 1);
    const after = await payoutEngine(deps()).dueSoon(founder);
    expect(after.find((view) => view.piece === soon.piece)?.overdue).toBe(true);
  });

  it("shows a test account test payouts only, and a real person's real ones", async () => {
    const test = await upToSchedule();
    const live = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(live.order, [live.piece], DELIVERED, false));
    clock = new Date('2026-12-07T06:00:00.000Z');
    const seenByFounder = (await payoutEngine(deps()).dueSoon(founder)).map((view) => view.piece);
    const seenByReal = (await payoutEngine(deps()).dueSoon(real)).map((view) => view.piece);
    expect(seenByFounder).toContain(test.piece);
    expect(seenByFounder).not.toContain(live.piece);
    expect(seenByReal).toContain(live.piece);
    expect(seenByReal).not.toContain(test.piece);
  });

  it('counts the open exceptions of each', async () => {
    const it = one();
    clock = new Date(DELIVERED.getTime() + 60_000);
    await deliveries(deps()).handle(delivered(it.order, [it.piece], DELIVERED));
    await payouts(deps()).handle(scheduled(it, '2026-12-09'));
    clock = new Date('2026-12-07T06:00:00.000Z');
    const view = (await payoutEngine(deps()).dueSoon(founder)).find((v) => v.piece === it.piece);
    expect(view?.openExceptions).toBe(1);
  });

  it('counts every open exception of a payout', async () => {
    const it = await upToSchedule();
    clock = DUE_AT;
    await releaseRun(deps());
    clock = new Date(DUE_AT.getTime() + 60_000);
    await payouts(deps()).handle(failed(it, 1));
    clock = new Date(DUE_AT.getTime() + 120_000);
    await payouts(deps()).handle(failed(it, 2));
    const view = (await payoutEngine(deps()).dueSoon(founder)).find((v) => v.piece === it.piece);
    expect(view).toMatchObject({ openExceptions: 2, overdue: true, status: 'compensating' });
  });

  it('is shown only to those who may see payouts', async () => {
    denied = 'payout.view';
    try {
      await expect(payoutEngine(deps()).dueSoon(founder)).rejects.toBeInstanceOf(NotPermitted);
    } finally {
      denied = undefined;
    }
  });
});
