import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { Bff, PaymentIntentsContract, RawRequest } from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import type { Envelope } from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { AccessContract } from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { PaymentDeps } from '../../src/application/deps.js';
import { reconcileDay } from '../../src/application/settlements.js';
import { WEBHOOK_PATH } from '../../src/application/webhook.js';
import { paymentGateway } from '../../src/application/wiring.js';
import type { PaymentGateway, SettlementReport } from '../../src/domain/gateway.js';
import {
  EVENT_ID_HEADER,
  SIGNATURE_HEADER,
  signRazorpay,
} from '../../src/infrastructure/razorpay-wire.js';
import {
  STAND_IN_SYNTHETIC_FEE_BP,
  standInGateway,
  type StandInGateway,
} from '../../src/infrastructure/stand-in.js';

// Intents, the webhook, refunds and settlements against the stand-in (tasks 3.14 to 3.18; decision
// 0097). Every amount is invented, and the stand-in's fee is its own labelled synthetic one.
const DATABASE = 'kalakar_payment';
const SECRET = 'test-webhook-secret-0123456789abcdefghij';
let database: TestPostgres | undefined;
let pool: Pool;
/** India's 17 December 2026, 11:30. */
let clock = new Date('2026-12-17T06:00:00.000Z');
let alarms: string[] = [];
let gateway: StandInGateway;
let intents: PaymentIntentsContract;
let webhook: Bff;

const refuseAll: AccessContract = {
  evaluate: () => Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' }),
};
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : error;
  }
  return 'no refusal';
};
const correlation = () => toDisplayId('req', newId('req'));
const buyer = () => toDisplayId('user', newId('user'));
const anOrder = () => toDisplayId('order', newId('order'));

function build(over: Partial<PaymentDeps> = {}) {
  gateway = standInGateway({
    siteOrigin: 'http://127.0.0.1:3100',
    now: () => clock,
    secret: SECRET,
  });
  const deps: PaymentDeps = {
    pool,
    access: () => refuseAll,
    production: false,
    gateway,
    alarm: (event) => {
      alarms.push(event);
    },
    now: () => clock,
    ...over,
  };
  ({ intents, webhook } = paymentGateway(deps));
  return deps;
}

const open = (order = anOrder(), amountMinor = 450_000n) =>
  intents.open({
    order,
    amountMinor,
    actor: buyer(),
    correlationId: correlation(),
    isSynthetic: true,
  });

const orderRefOf = async (intent: string): Promise<string> => {
  const [row] = await sql(
    'SELECT gateway_intent_ref FROM app.payment_intent WHERE display_id = $1',
    [intent],
  );
  return String(row?.['gateway_intent_ref']);
};

const lastOutbox = async (): Promise<number> => {
  const [row] = await sql('SELECT coalesce(max(outbox_id), 0)::int AS n FROM app.outbox');
  return Number(row?.['n']);
};
const sent = async (type: string, after: number): Promise<Envelope[]> => {
  const rows = await sql(
    'SELECT envelope FROM app.outbox WHERE event_type = $1 AND outbox_id > $2 ORDER BY outbox_id',
    [type, after],
  );
  return rows.map(({ envelope }) => envelope as Envelope);
};
const logged = async (intent: string) =>
  sql(
    `SELECT e.event_type, e.processing_outcome, e.rejection_reason_code, e.signature_verified,
            e.within_replay_window
       FROM app.gateway_event e JOIN app.payment_intent p USING (payment_intent_id)
      WHERE p.display_id = $1 ORDER BY e.recorded_at`,
    [intent],
  );
const stateOf = async (intent: string) => {
  const [row] = await sql(
    `SELECT state, failure_class, captured_amount_minor::text AS captured,
            refunded_amount_minor::text AS refunded, captured_at
       FROM app.payment_intent WHERE display_id = $1`,
    [intent],
  );
  return row;
};

/** A call signed as Razorpay signs one, with this test's secret. */
async function call(
  body: Record<string, unknown>,
  over: { secret?: string; eventId?: string; bytes?: Uint8Array; noSignature?: boolean } = {},
) {
  const bytes = over.bytes ?? Buffer.from(JSON.stringify(body), 'utf8');
  const headers: Record<string, string> = {
    [EVENT_ID_HEADER]: over.eventId ?? `evt_${newUuidV7().replaceAll('-', '').slice(0, 14)}`,
  };
  if (over.noSignature !== true) {
    headers[SIGNATURE_HEADER] = signRazorpay(over.secret ?? SECRET, bytes);
  }
  const raw: RawRequest = { body: bytes, header: (name) => headers[name.toLowerCase()] };
  return webhook.handle({
    method: 'POST',
    path: WEBHOOK_PATH,
    query: {},
    body: undefined,
    caller: null,
    raw,
    correlationId: correlation(),
  });
}

const captured = (orderRef: string, amount: number, createdAt = clock) => ({
  entity: 'event',
  account_id: 'acc_Test',
  event: 'payment.captured',
  contains: ['payment'],
  created_at: Math.floor(createdAt.getTime() / 1000),
  payload: {
    payment: {
      entity: {
        id: 'pay_TestPayment0001',
        amount,
        currency: 'INR',
        status: 'captured',
        order_id: orderRef,
        method: 'upi',
        email: 'someone@example.invalid',
        contact: '+910000000000',
      },
    },
  },
});

beforeAll(async () => {
  database = await startPostgres(['DM-04']);
  pool = createPool({ ...database.connection(DATABASE, 'kalakar_payment_app'), max: 6 });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await database?.stop();
});

beforeEach(() => {
  alarms = [];
  clock = new Date(clock.getTime() + 61 * 60 * 1000);
  build();
});

describe('intents (DM-04 §03)', () => {
  it('opens one intent per order, with a gateway order and the page to pay on', async () => {
    const order = anOrder();
    const first = await open(order);
    expect(first.view.state).toBe('created');
    expect(first.view.order).toBe(order);
    expect(first.view.gateway).toBe('stand_in');
    expect(first.handoff.url).toMatch(
      /^http:\/\/127\.0\.0\.1:3100\/api\/buyer\/pay\/stand-in\?order=order_/,
    );
    const again = await open(order);
    expect(again.view.intent).toBe(first.view.intent);
    expect(again.handoff.url).toBe(first.handoff.url);
    expect(await codeOf(open(order, 1n))).toBe('PAYMENT.INTENT_DIFFERS');
    const [row] = await sql(
      'SELECT idempotency_key, gateway_intent_ref FROM app.payment_intent WHERE display_id = $1',
      [first.view.intent],
    );
    expect(row?.['idempotency_key']).toBe(order);
    expect(String(row?.['gateway_intent_ref'])).toMatch(/^order_[A-Za-z0-9]{14}$/);
    expect(gateway.attempt(String(row?.['gateway_intent_ref']))).toMatchObject({
      intent: first.view.intent,
      amountMinor: 450_000n,
      state: 'open',
    });
  });

  it('refuses what cannot be an intent, and pays nothing without a gateway', async () => {
    expect(
      await codeOf(
        intents.open({
          order: 'order_nonsense',
          amountMinor: 1n,
          actor: buyer(),
          correlationId: correlation(),
          isSynthetic: true,
        }),
      ),
    ).toBe('PAYMENT.BAD_REQUEST');
    expect(await codeOf(open(anOrder(), 0n))).toBe('PAYMENT.BAD_REQUEST');
    build({ production: true });
    expect(await codeOf(open())).toBe('PAYMENT.BAD_REQUEST');
    build({ gateway: null });
    expect(await codeOf(open())).toBe('PAYMENT.GATEWAY_OFF');
  });

  it('makes the gateway order again when the first was never made', async () => {
    const broken: PaymentGateway = {
      ...standInGateway({ siteOrigin: 'http://127.0.0.1:3100', now: () => clock }),
      createOrder: () => Promise.reject(new Error('down')),
    };
    build({ gateway: broken });
    const order = anOrder();
    expect(await codeOf(open(order))).toBe('PAYMENT.GATEWAY_UNAVAILABLE');
    expect(alarms).toContain('payment.gateway_order_not_made');
    build();
    const made = await open(order);
    expect(made.view.state).toBe('created');
    expect(await orderRefOf(made.view.intent)).toMatch(/^order_/);
  });
});

describe('the webhook (DM-04 §04)', () => {
  it('records a payment the stand-in takes: pending, then captured, and tells everyone once', async () => {
    const { view } = await open();
    const before = await lastOutbox();
    await gateway.finish(await orderRefOf(view.intent), 'paid');
    expect(await stateOf(view.intent)).toMatchObject({ state: 'captured', captured: '450000' });
    expect((await logged(view.intent)).map((one) => one['processing_outcome'])).toEqual([
      'applied',
      'applied',
    ]);
    const told = await sent('PaymentCaptured', before);
    expect(told).toHaveLength(1);
    expect(told[0]?.aggregate_id).toBe(view.intent);
    expect(told[0]?.payload).toEqual({
      order_ref: view.order,
      currency_code: 'INR',
      captured_minor: '450000',
      method: 'card',
      captured_at: expect.any(String),
    });
    expect(told[0]?.is_synthetic).toBe(true);
    expect((await intents.view(view.intent))?.state).toBe('captured');
    expect((await intents.forOrder(view.order))?.intent).toBe(view.intent);
  });

  it('records a declined payment by its class only, and nothing of the gateway’s words', async () => {
    const { view } = await open();
    const before = await lastOutbox();
    await gateway.finish(await orderRefOf(view.intent), 'declined');
    expect(await stateOf(view.intent)).toMatchObject({
      state: 'failed',
      failure_class: 'user_declined',
    });
    const told = await sent('PaymentFailed', before);
    expect(told.map((one) => one.payload)).toEqual([
      { order_ref: view.order, failure_class: 'user_declined', failed_at: expect.any(String) },
    ]);
    expect(JSON.stringify(told)).not.toMatch(/card_declined|BAD_REQUEST|Payment failed/);
  });

  it('refuses a call it cannot prove, changes nothing, and logs why', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    const body = captured(ref, 450_000);
    expect((await call(body, { secret: 'not-the-secret' })).status).toBe(401);
    expect((await call(body, { noSignature: true })).status).toBe(401);
    const bytes = Buffer.from(JSON.stringify(body), 'utf8');
    const tampered = Buffer.from(
      JSON.stringify({ ...body, created_at: body.created_at + 1 }),
      'utf8',
    );
    const headers: Record<string, string> = {
      [SIGNATURE_HEADER]: signRazorpay(SECRET, bytes),
      [EVENT_ID_HEADER]: 'evt_Tampered00001',
    };
    const answer = await webhook.handle({
      method: 'POST',
      path: WEBHOOK_PATH,
      query: {},
      body: undefined,
      caller: null,
      raw: { body: tampered, header: (name) => headers[name.toLowerCase()] },
      correlationId: correlation(),
    });
    expect(answer.status).toBe(401);
    expect((await stateOf(view.intent))?.['state']).toBe('created');
    const rows = await sql(
      `SELECT processing_outcome, rejection_reason_code, signature_verified
         FROM app.gateway_event WHERE processing_outcome = 'rejected_signature'
          AND recorded_at > $1`,
      [new Date(Date.now() - 60_000)],
    );
    expect(rows.length).toBeGreaterThanOrEqual(3);
    expect(rows.every((row) => row['signature_verified'] === false)).toBe(true);
    expect(alarms).toContain('payment.webhook_unproven');
  });

  it('applies a call within Razorpay’s 24 hours of retries, and refuses an older one', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    const old = new Date(clock.getTime() - 25 * 60 * 60 * 1000);
    expect((await call(captured(ref, 450_000, old))).status).toBe(400);
    expect((await stateOf(view.intent))?.['state']).toBe('created');
    const [stale] = await sql(
      `SELECT signature_verified, within_replay_window, rejection_reason_code FROM app.gateway_event
        WHERE processing_outcome = 'rejected_stale' ORDER BY recorded_at DESC LIMIT 1`,
    );
    expect(stale).toEqual({
      signature_verified: true,
      within_replay_window: false,
      rejection_reason_code: 'GATEWAY.OUTSIDE_WINDOW',
    });
    const ahead = new Date(clock.getTime() + 6 * 60 * 1000);
    expect((await call(captured(ref, 450_000, ahead))).status).toBe(400);
    const retried = new Date(clock.getTime() - 23 * 60 * 60 * 1000);
    expect((await call(captured(ref, 450_000, retried))).status).toBe(200);
    expect((await stateOf(view.intent))?.['state']).toBe('captured');
  });

  it('applies an event once however often it arrives, and a second capture of the same money not at all', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    const before = await lastOutbox();
    const body = captured(ref, 450_000);
    for (let i = 0; i < 3; i += 1) {
      expect((await call(body, { eventId: 'evt_SameEvent00001' })).status).toBe(200);
    }
    expect((await call(body, { eventId: 'evt_OtherEvent0001' })).status).toBe(200);
    expect(await sent('PaymentCaptured', before)).toHaveLength(1);
    expect((await logged(view.intent)).map((one) => one['processing_outcome'])).toEqual([
      'applied',
      'duplicate_ignored',
      'duplicate_ignored',
      'duplicate_ignored',
    ]);
    const [seen] = await sql(
      `SELECT seen_count FROM app.gateway_event_seen WHERE provider_event_id = 'evt_SameEvent00001'`,
    );
    expect(seen?.['seen_count']).toBe(3);
    expect((await stateOf(view.intent))?.['captured']).toBe('450000');
  });

  it('refuses a capture of another amount and tells a person; ignores orders that are not ours', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    expect((await call(captured(ref, 450_001))).status).toBe(200);
    expect((await stateOf(view.intent))?.['state']).toBe('created');
    expect((await logged(view.intent)).map((one) => one['rejection_reason_code'])).toEqual([
      'GATEWAY.AMOUNT_MISMATCH',
    ]);
    expect(alarms).toContain('payment.capture_differs');
    expect((await call(captured('order_NotOurs0000001', 450_000))).status).toBe(200);
    const [unknown] = await sql(
      `SELECT processing_outcome, payment_intent_id FROM app.gateway_event
        WHERE rejection_reason_code = 'GATEWAY.UNKNOWN_ORDER' ORDER BY recorded_at DESC LIMIT 1`,
    );
    expect(unknown).toEqual({ processing_outcome: 'rejected_unknown', payment_intent_id: null });
  });

  it('answers 400 to a signed body it cannot read, and 404 anywhere else', async () => {
    expect((await call({}, { bytes: Buffer.from('not json', 'utf8') })).status).toBe(400);
    expect(
      (
        await webhook.handle({
          method: 'POST',
          path: '/razorpay/other',
          query: {},
          body: undefined,
          caller: null,
          correlationId: correlation(),
        })
      ).status,
    ).toBe(404);
    expect(webhook.isPublic('POST', WEBHOOK_PATH)).toBe(true);
    expect(webhook.isPublic('GET', WEBHOOK_PATH)).toBe(false);
  });

  it('records a capture after a failure: the documented late capture (F-16)', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    const before = await lastOutbox();
    await gateway.finish(ref, 'declined');
    await gateway.captureAfterFailure(ref);
    expect(await stateOf(view.intent)).toMatchObject({ state: 'captured', failure_class: null });
    expect((await sent('PaymentFailed', before)).length).toBe(1);
    expect((await sent('PaymentCaptured', before)).length).toBe(1);
  });
});

describe('abandonment (decision 0097)', () => {
  it('fails an intent the buyer walked away from, after asking the gateway', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    await gateway.finish(ref, 'cancelled');
    const before = await lastOutbox();
    const after = await intents.abandon({
      intent: view.intent,
      actor: buyer(),
      correlationId: correlation(),
    });
    expect(after).toMatchObject({ state: 'failed', failureClass: 'user_abandoned' });
    expect(
      (await sent('PaymentFailed', before)).map((one) => one.payload['failure_class']),
    ).toEqual(['user_abandoned']);
    expect(await intents.status(view.intent)).toEqual({
      kind: 'failed',
      failureClass: 'user_abandoned',
    });
  });

  it('never calls a payment in flight abandoned, and leaves a taken one to its webhook', async () => {
    const pending = await open();
    const ref = await orderRefOf(pending.view.intent);
    await gateway.finish(ref, 'pending');
    expect(
      await codeOf(
        intents.abandon({
          intent: pending.view.intent,
          actor: buyer(),
          correlationId: correlation(),
        }),
      ),
    ).toBe('PAYMENT.STILL_PAYING');
    expect(await intents.status(pending.view.intent)).toEqual({ kind: 'pending' });
    await gateway.settlePending(ref, 'captured');
    expect(
      (
        await intents.abandon({
          intent: pending.view.intent,
          actor: buyer(),
          correlationId: correlation(),
        })
      ).state,
    ).toBe('captured');
  });

  it('says it cannot tell when the gateway cannot be asked', async () => {
    const { view } = await open();
    const deaf: PaymentGateway = { ...gateway, status: () => Promise.reject(new Error('down')) };
    build({ gateway: deaf });
    expect(
      await codeOf(
        intents.abandon({ intent: view.intent, actor: buyer(), correlationId: correlation() }),
      ),
    ).toBe('PAYMENT.GATEWAY_UNAVAILABLE');
    expect(await intents.status(view.intent)).toEqual({ kind: 'unknown' });
  });
});

describe('refunds (DM-04 §09, revision 1.3)', () => {
  async function paid(amount = 450_000n) {
    const { view } = await open(anOrder(), amount);
    await gateway.finish(await orderRefOf(view.intent), 'paid');
    return view;
  }
  const refundOf = (intent: string, key: string, amountMinor: bigint | null = null) =>
    intents.refund({
      intent,
      amountMinor,
      reasonCode: 'REFUND.LATE_CAPTURE',
      key,
      actor: 'system:eng_order.saga_runner',
      correlationId: correlation(),
    });

  it('returns money taken before any invoice, once per key, and tells everyone when it lands', async () => {
    const view = await paid();
    const key = `refund:${view.intent}:late`;
    const first = await refundOf(view.intent, key);
    expect(first).toMatchObject({
      state: 'processing',
      beforeInvoice: true,
      amountMinor: 450_000n,
    });
    expect((await refundOf(view.intent, key)).refund).toBe(first.refund);
    const before = await lastOutbox();
    await gateway.flush();
    expect(await stateOf(view.intent)).toMatchObject({ state: 'refunded', refunded: '450000' });
    const [done] = await intents.refunds(view.intent);
    expect(done).toMatchObject({ state: 'completed', completedAt: expect.any(Date) });
    const told = await sent('RefundCompleted', before);
    expect(told.map((one) => one.payload)).toEqual([
      {
        order_ref: view.order,
        refund_ref: first.refund,
        currency_code: 'INR',
        refunded_minor: '450000',
        reason_code: 'REFUND.LATE_CAPTURE',
        credit_note_ref: null,
        completed_at: expect.any(String),
      },
    ]);
    // The webhook again changes nothing.
    await gateway.flush();
    expect(await sent('RefundCompleted', before)).toHaveLength(1);
    expect(await codeOf(refundOf(view.intent, 'another'))).toBe('PAYMENT.NOT_CAPTURED');
  });

  it('refunds in parts, never more than was taken', async () => {
    const view = await paid(300_000n);
    await refundOf(view.intent, 'part-1', 100_000n);
    expect(await codeOf(refundOf(view.intent, 'part-2', 200_001n))).toBe(
      'PAYMENT.NOTHING_TO_REFUND',
    );
    await gateway.flush();
    expect(await stateOf(view.intent)).toMatchObject({
      state: 'partly_refunded',
      refunded: '100000',
    });
    const rest = await refundOf(view.intent, 'part-3');
    expect(rest.amountMinor).toBe(200_000n);
    await gateway.flush();
    expect(await stateOf(view.intent)).toMatchObject({ state: 'refunded', refunded: '300000' });
  });

  it('refuses what was never taken, reuses no key across payments, and tells a person of a failed refund', async () => {
    const { view: open1 } = await open();
    expect(await codeOf(refundOf(open1.intent, 'never'))).toBe('PAYMENT.NOT_CAPTURED');
    const a = await paid();
    const b = await paid();
    await refundOf(a.intent, 'shared-key');
    expect(await codeOf(refundOf(b.intent, 'shared-key'))).toBe('PAYMENT.REFUND_KEY_REUSED');
    gateway.nextRefund('failed');
    await refundOf(b.intent, 'will-fail');
    await gateway.flush();
    const states = (await intents.refunds(b.intent)).map((one) => one.state);
    expect(states).toEqual(['failed']);
    expect(alarms).toContain('payment.refund_failed');
    expect((await stateOf(b.intent))?.['state']).toBe('captured');
  });

  it('wants a credit note first for a sale that has its invoice', async () => {
    const view = await paid();
    const [order] = await sql('SELECT order_ref FROM app.payment_intent WHERE display_id = $1', [
      view.intent,
    ]);
    const rate = newUuidV7();
    await sql(
      `INSERT INTO app.hsn_rate (hsn_rate_id, hsn_code, description, rate_bp, effective_from, confirmed_by_ca)
       VALUES ($1, $2, 'Synthetic test rate', 500, '2026-04-01', true)`,
      [rate, String(98_000_000 + Math.floor(Math.random() * 999_999))],
    );
    await sql(
      `INSERT INTO app.invoice_register (invoice_id, invoice_number, series, financial_year,
         serial_in_series, order_ref, buyer_kind, place_of_supply, gross_minor, tax_minor, net_minor,
         hsn_rate_id, rate_bp_snapshot, issued_at, is_synthetic)
       VALUES ($1, 'KLK/B2C/35-36/1', 'B2C', '35-36', 1, $2, 'consumer', '02', 450000, 21429,
         428571, $3, 500, now(), true)`,
      [newUuidV7(), order?.['order_ref'], rate],
    );
    expect(await codeOf(refundOf(view.intent, 'invoiced'))).toBe('PAYMENT.CREDIT_NOTE_FIRST');
  });
});

describe('settlements (DM-04 §10)', () => {
  const dayOf = (at: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(at);

  it('records the stand-in’s day: gross, its synthetic fee and the net', async () => {
    clock = new Date('2027-01-06T05:00:00.000Z');
    const deps = build();
    const a = await open(anOrder(), 200_000n);
    await gateway.finish(await orderRefOf(a.view.intent), 'paid');
    const b = await open(anOrder(), 300_000n);
    await gateway.finish(await orderRefOf(b.view.intent), 'paid');
    await intents.refund({
      intent: b.view.intent,
      amountMinor: 100_000n,
      reasonCode: 'REFUND.QC_FAILED',
      key: 'settle-refund-2',
      actor: 'system:eng_order.saga_runner',
      correlationId: correlation(),
    });
    await gateway.flush();
    const before = await lastOutbox();
    await reconcileDay(deps, dayOf(clock));
    await reconcileDay(deps, dayOf(clock));
    const fee = ((200_000n + 300_000n) * STAND_IN_SYNTHETIC_FEE_BP) / 10_000n;
    const settlements = await sql(
      `SELECT state, gross_minor::text AS gross, fee_minor::text AS fee, net_minor::text AS net,
              variance_minor::text AS variance
         FROM app.settlement WHERE settled_on = $1`,
      [dayOf(clock)],
    );
    expect(settlements).toEqual([
      {
        state: 'reconciled',
        gross: '400000',
        fee: fee.toString(),
        net: (400_000n - fee).toString(),
        variance: '0',
      },
    ]);
    const lines = await sql(
      `SELECT l.amount_minor::text AS amount, l.matched FROM app.settlement_line l
         JOIN app.settlement s USING (settlement_id) WHERE s.settled_on = $1
        ORDER BY l.amount_minor`,
      [dayOf(clock)],
    );
    expect(lines).toEqual([
      { amount: '-100000', matched: true },
      { amount: '200000', matched: true },
      { amount: '300000', matched: true },
    ]);
    const told = await sent('SettlementReconciled', before);
    expect(told).toHaveLength(1);
    expect(told[0]?.payload).toMatchObject({
      gateway: 'stand_in',
      settled_on: dayOf(clock),
      gross_minor: '400000',
      fee_minor: fee.toString(),
      net_minor: (400_000n - fee).toString(),
    });
  });

  it('keeps a settlement with money it cannot explain disputed, and tells a person', async () => {
    clock = new Date('2027-01-07T05:00:00.000Z');
    const deps = build();
    const a = await open(anOrder(), 200_000n);
    const ref = await orderRefOf(a.view.intent);
    await gateway.finish(ref, 'paid');
    const report: SettlementReport = {
      settlementRef: 'setl_TestDisputed01',
      settledOn: dayOf(clock),
      items: [
        {
          kind: 'payment',
          entityRef: 'pay_A',
          paymentRef: 'pay_A',
          orderRef: ref,
          amountMinor: 200_000n,
          feeMinor: 0n,
          taxMinor: 0n,
        },
        {
          kind: 'payment',
          entityRef: 'pay_B',
          paymentRef: 'pay_B',
          orderRef: 'order_Unknown000001',
          amountMinor: 50_000n,
          feeMinor: 0n,
          taxMinor: 0n,
        },
      ],
    };
    const odd: PaymentGateway = { ...gateway, settlements: () => Promise.resolve([report]) };
    const before = await lastOutbox();
    await reconcileDay({ ...deps, gateway: odd }, dayOf(clock));
    const [row] = await sql(
      `SELECT state, variance_minor::text AS variance, reconciled_at FROM app.settlement
        WHERE gateway_settlement_ref = 'setl_TestDisputed01'`,
    );
    expect(row).toEqual({ state: 'disputed', variance: '50000', reconciled_at: null });
    expect(alarms).toContain('payment.settlement_disputed');
    expect(await sent('SettlementReconciled', before)).toHaveLength(0);
  });
});

describe('what fault batch AG found', () => {
  const failedBody = (orderRef: string, createdAt = clock) => ({
    entity: 'event',
    account_id: 'acc_Test',
    event: 'payment.failed',
    contains: ['payment'],
    created_at: Math.floor(createdAt.getTime() / 1000),
    payload: {
      payment: {
        entity: {
          id: 'pay_TestPayment0002',
          amount: 450_000,
          currency: 'INR',
          status: 'failed',
          order_id: orderRef,
          method: 'card',
          error_reason: 'card_declined',
          error_source: 'customer',
        },
      },
    },
  });

  it('never applies an event ID seen once, even to another payment (AG08, AG15)', async () => {
    const a = (await open()).view;
    const b = (await open()).view;
    const reused = 'evt_ReusedEvent001';
    expect(
      (await call(captured(await orderRefOf(a.intent), 450_000), { eventId: reused })).status,
    ).toBe(200);
    expect(
      (await call(captured(await orderRefOf(b.intent), 450_000), { eventId: reused })).status,
    ).toBe(200);
    expect((await stateOf(a.intent))?.['state']).toBe('captured');
    expect((await stateOf(b.intent))?.['state']).toBe('created');
    expect((await logged(b.intent)).map((one) => one['processing_outcome'])).toEqual([
      'duplicate_ignored',
    ]);
  });

  it('counts a refund once when the gateway tells it twice under two event IDs (AG12)', async () => {
    const { view } = await open();
    await gateway.finish(await orderRefOf(view.intent), 'paid');
    const done = await intents.refund({
      intent: view.intent,
      amountMinor: 100_000n,
      reasonCode: 'REFUND.QC_FAILED',
      key: `twice:${view.intent}`,
      actor: 'system:eng_order.saga_runner',
      correlationId: correlation(),
    });
    await gateway.flush();
    expect(await stateOf(view.intent)).toMatchObject({
      state: 'partly_refunded',
      refunded: '100000',
    });
    const [row] = await sql('SELECT gateway_refund_ref FROM app.refund WHERE refund_id = $1', [
      done.refund,
    ]);
    const before = await lastOutbox();
    const again = {
      entity: 'event',
      account_id: 'acc_Test',
      event: 'refund.processed',
      contains: ['refund'],
      created_at: Math.floor(clock.getTime() / 1000),
      payload: {
        refund: {
          entity: {
            id: String(row?.['gateway_refund_ref']),
            payment_id: 'pay_TestPayment0003',
            amount: 100_000,
            receipt: done.refund,
            status: 'processed',
          },
        },
      },
    };
    expect((await call(again, { eventId: 'evt_RefundAgain001' })).status).toBe(200);
    expect(await stateOf(view.intent)).toMatchObject({
      state: 'partly_refunded',
      refunded: '100000',
    });
    expect(await sent('RefundCompleted', before)).toHaveLength(0);
    expect((await logged(view.intent)).at(-1)?.['processing_outcome']).toBe('duplicate_ignored');
  });

  it('never fails a payment already captured, whatever arrives after (AG16)', async () => {
    const { view } = await open();
    const ref = await orderRefOf(view.intent);
    await gateway.finish(ref, 'paid');
    const before = await lastOutbox();
    expect((await call(failedBody(ref))).status).toBe(200);
    expect(await stateOf(view.intent)).toMatchObject({ state: 'captured', failure_class: null });
    expect(await sent('PaymentFailed', before)).toHaveLength(0);
    expect((await logged(view.intent)).at(-1)?.['processing_outcome']).toBe('duplicate_ignored');
  });

  it('disputes a capture line of another amount than was captured (AG24)', async () => {
    clock = new Date('2027-01-08T05:00:00.000Z');
    const deps = build();
    const { view } = await open(anOrder(), 200_000n);
    const ref = await orderRefOf(view.intent);
    await gateway.finish(ref, 'paid');
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(clock);
    const report: SettlementReport = {
      settlementRef: 'setl_TestDiffers001',
      settledOn: day,
      items: [
        {
          kind: 'payment',
          entityRef: 'pay_C',
          paymentRef: 'pay_C',
          orderRef: ref,
          amountMinor: 199_000n,
          feeMinor: 0n,
          taxMinor: 0n,
        },
      ],
    };
    const odd: PaymentGateway = { ...gateway, settlements: () => Promise.resolve([report]) };
    await reconcileDay({ ...deps, gateway: odd }, day);
    const [row] = await sql(
      `SELECT s.state, l.matched, l.mismatch_reason_code FROM app.settlement s
         JOIN app.settlement_line l USING (settlement_id)
        WHERE s.gateway_settlement_ref = 'setl_TestDiffers001'`,
    );
    expect(row).toEqual({
      state: 'disputed',
      matched: false,
      mismatch_reason_code: 'SETTLE.AMOUNT_DIFFERS',
    });
    expect(alarms).toContain('payment.settlement_disputed');
  });

  it('records a day once however often it is reconciled, without a word to anyone (AG26)', async () => {
    clock = new Date('2027-01-09T05:00:00.000Z');
    const deps = build();
    const { view } = await open(anOrder(), 200_000n);
    await gateway.finish(await orderRefOf(view.intent), 'paid');
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(clock);
    await reconcileDay(deps, day);
    await reconcileDay(deps, day);
    expect(await sql('SELECT state FROM app.settlement WHERE settled_on = $1', [day])).toEqual([
      { state: 'reconciled' },
    ]);
    expect(alarms).toEqual([]);
  });
});
