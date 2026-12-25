import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { ContractRegistry, LEDGER_DESK, type PieceTerms } from '@kalakar/contracts';
import { createPool, transaction, type Pool } from '@kalakar/db';
import {
  CreditNoteIssued,
  InvoiceIssued,
  OrderDelivered,
  PaymentCaptured,
  PayoutFailed,
  PayoutReleased,
  PayoutScheduled,
  PostingRecorded,
  RefundCompleted,
  ReserveShortfallForecast,
  SettlementReconciled,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
} from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  needsElevation,
  systemAuthority,
  type AccessContract,
  type AccessRequest,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { LedgerDeps } from '../../src/application/deps.js';
import { post } from '../../src/application/books.js';
import { ledgerDesk } from '../../src/application/desk.js';
import { trialBalance } from '../../src/application/proof.js';
import { delivery, invoicing, money } from '../../src/events/consumers.js';
import { LEDGER } from '../../src/index.js';

// The ledger and the makers' payouts (tasks 2.26 to 2.32; DM-03). Every amount, maker, piece and
// bank reference is invented (§B14).
const DATABASE = 'kalakar_ledger';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const founder = person();
const otherFounder = person();
/** Not a test account. */
const real = person();
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
let database: TestPostgres | undefined;
let pool: Pool;
/** India's 14 December 2026, 11:30. */
const DAY = new Date('2026-12-14T06:00:00.000Z');
const HOUR = 3_600_000;
let clock = DAY;
const terms = new Map<string, PieceTerms>();
let termsAsked: string[][] = [];
const alarms: [string, Readonly<Record<string, string | number>>][] = [];

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission } = request;
    if (permission === denied) return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    return Promise.resolve({
      kind: 'permit',
      authority: {
        context: {
          actor: caller.actor,
          correlationId: caller.correlationId,
          isSynthetic: caller.actor !== real.actor,
        },
        permissionUsed: permission,
        granted: { via: 'direct_grant' },
        elevation: needsElevation(request)
          ? { kind: 'step_up', elevationId: newUuidV7() }
          : { kind: 'none' },
      },
    });
  },
};
const deps = (over: Partial<LedgerDeps> = {}): LedgerDeps => ({
  pool,
  access: () => access,
  terms: () => ({
    terms: (pieces) => {
      termsAsked.push([...pieces]);
      return Promise.resolve(pieces.flatMap((piece) => terms.get(piece) ?? []));
    },
  }),
  production: false,
  alarm: (event, fields) => {
    alarms.push([event, fields]);
  },
  now: () => clock,
  ...over,
});
const desk = (over: Partial<LedgerDeps> = {}) => ledgerDesk(deps(over));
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
const envelope = (draft: EnvelopeDraft): Envelope => ({ ...draft, recorded_at: rfc3339(clock) });
const context = { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true };

const invoiced = (
  over: { tax?: string; kind?: 'consumer' | 'corporate'; synthetic?: boolean } = {},
) => {
  const invoice = newUuidV7();
  const order = toDisplayId('order', newId('order'));
  const draft = InvoiceIssued.create({
    aggregateId: toDisplayId('pay', invoice as never),
    context: { ...context, isSynthetic: over.synthetic ?? true },
    payload: {
      invoice_ref: invoice,
      invoice_number: 'KLK/B2C/26-27/1',
      series: 'B2C',
      financial_year: '26-27',
      order_ref: order,
      buyer_kind: over.kind ?? 'consumer',
      gross_minor: '200000',
      tax_minor: over.tax ?? '9524',
      net_minor: '190476',
      currency_code: 'INR',
      rate_bp: 500,
      issued_at: rfc3339(clock),
    },
  });
  return { invoice, order, event: envelope(draft) };
};
const credited = (of: ReturnType<typeof invoiced>, tax = '-9524') =>
  envelope(
    CreditNoteIssued.create({
      aggregateId: of.event.aggregate_id,
      context,
      payload: {
        invoice_ref: newUuidV7(),
        invoice_number: 'KLK/CN/26-27/1',
        series: 'CN_B2C',
        financial_year: '26-27',
        reverses_invoice_ref: of.invoice,
        reverses_invoice_number: 'KLK/B2C/26-27/1',
        order_ref: of.order,
        buyer_kind: 'consumer',
        gross_minor: '-200000',
        tax_minor: tax,
        net_minor: '-190476',
        currency_code: 'INR',
        rate_bp: 500,
        issued_at: rfc3339(clock),
      },
    }),
  );

/** A maker, a piece agreed at a payout, as SVC-03 would tell it. */
function agreed(payoutMinor = 110_500n, artisan = toDisplayId('artisan', newId('artisan'))) {
  const piece = toDisplayId('piece', newId('piece'));
  terms.set(piece, { piece, artisan, payoutMinor, rateVersion: newUuidV7() });
  return { piece, artisan };
}
function deliveredAt(
  at: Date,
  pieces: readonly string[],
  net = '190476',
  synthetic = true,
): Envelope {
  return envelope(
    OrderDelivered.create({
      aggregateId: toDisplayId('order', newId('order')),
      context: { ...context, isSynthetic: synthetic },
      payload: {
        shipment_ref: toDisplayId('shipment', newId('shipment')),
        delivered_at: rfc3339(at),
        evidence_ref: newUuidV7(),
        piece_refs: [...pieces],
        gross_minor: '200000',
        tax_minor: '9524',
        net_minor: net,
        currency_code: 'INR',
      },
    }),
  );
}
/** Lines of the postings recorded for one event. */
const linesOf = async (event: string) =>
  (
    await sql(
      `SELECT l.account_code AS a, l.side AS s, l.amount_minor::text AS m
         FROM app.posting p JOIN app.posting_line l USING (posting_id)
        WHERE p.event_id = $1 ORDER BY l.line_no`,
      [event],
    )
  ).map(({ a, s, m }) => `${String(a)} ${String(s)} ${String(m)}`);
const lastSent = async () =>
  Number((await sql('SELECT coalesce(max(outbox_id), 0)::int AS n FROM app.outbox'))[0]?.['n']);
const sent = async (type: string, after: number): Promise<Envelope[]> =>
  (
    await sql(
      'SELECT envelope FROM app.outbox WHERE event_type = $1 AND outbox_id > $2 ORDER BY outbox_id',
      [type, after],
    )
  ).map(({ envelope: one }) => one as Envelope);
const payoutOf = async (piece: string) =>
  String(
    (
      await sql(
        `SELECT p.display_id FROM app.payout p JOIN app.payout_line l USING (payout_id)
          WHERE l.piece_ref = $1`,
        [fromDisplayId('piece', piece)],
      )
    )[0]?.['display_id'],
  );
const balance = async () =>
  BigInt(
    String((await sql(`SELECT balance_minor FROM app.reserve_balance`))[0]?.['balance_minor']),
  );
/** Money into the reserve, as a founder records it from the bank. */
const fund = (amountMinor: bigint) =>
  desk().moveReserve(founder, {
    movement: newUuidV7(),
    direction: 'fund',
    amountMinor,
    reason: 'correction',
  });
/** A delivered piece's payout, due, approved by one founder and started by the other. */
async function started(payoutMinor = 110_500n) {
  const { piece, artisan } = agreed(payoutMinor);
  const event = deliveredAt(new Date(DAY.getTime() - 8 * 24 * HOUR), [piece]);
  await delivery(deps()).handle(event);
  const payout = await payoutOf(piece);
  await desk().approvePayout(founder, payout);
  await desk().startPayout(otherFounder, { payout, attempt: newUuidV7() });
  return { piece, artisan, payout };
}

it('refuses the journey clock outside test even before opening the books', async () => {
  for (const env of [{}, { KALAKAR_ENV: 'development' }, { KALAKAR_ENV: 'production' }]) {
    await expect(async () =>
      LEDGER.start({
        env,
        contracts: new ContractRegistry(),
        provide: () => undefined,
        testBusinessTime: () => new Date(),
      }),
    ).rejects.toThrow('LEDGER.TEST_CLOCK');
  }
});

beforeAll(async () => {
  database = await startPostgres(['DM-03']);
  pool = createPool({ ...database.connection(DATABASE, 'kalakar_ledger_app'), max: 8 });
  const { host, port } = database.connection(DATABASE, 'kalakar_ledger_migrator');
  const env = {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: host,
    KLK_PG_PORT: port.toString(),
    KLK_PG_TRUST: 'true',
  };
  await LEDGER.seed?.({ env, auditActions: [] });
  await sql(`UPDATE app.reserve_balance SET balance_minor = 7`);
  await LEDGER.seed?.({ env, auditActions: [] });
}, 180_000);
afterAll(async () => {
  await pool.end();
  await database?.stop();
});
beforeEach(async () => {
  asked = [];
  denied = undefined;
  clock = DAY;
  termsAsked = [];
  alarms.length = 0;
  // Each test begins with an empty reserve, as the seed leaves it.
  const now = await balance();
  if (now > 0n) {
    await desk().moveReserve(founder, {
      movement: newUuidV7(),
      direction: 'release',
      amountMinor: now,
      reason: 'correction',
    });
  }
});

describe('the chart of accounts (2.26)', () => {
  it('seeds blueprint §15’s chart, and a seed run again sets nothing back', async () => {
    const accounts = await desk().accounts(founder);
    expect(accounts.map(({ code }) => code)).toEqual([
      '1000',
      '1010',
      '1100',
      '1200',
      '1300',
      '1400',
      '2000',
      '2100',
      '2200',
      '2300',
      '2400',
      '4000',
      '4100',
      '4200',
      '5000',
      '5100',
      '6000',
      '6100',
      '6200',
      '6300',
      '6400',
      '6500',
      '6600',
    ]);
    const flags = await sql(
      `SELECT account_code FROM app.account WHERE is_reserve OR is_bank_reconciled ORDER BY 1`,
    );
    expect(flags.map(({ account_code: code }) => code)).toEqual(['1000', '1010']);
    // The reserve the first seed made, set by hand to 7 and then emptied by the test's start.
    expect(
      await sql(`SELECT count(*)::int AS n FROM app.reserve_movement WHERE amount_minor = 7`),
    ).toEqual([{ n: 1 }]);
  });
});

describe('the money as the gateway moved it (decision 0099)', () => {
  const pay = () => toDisplayId('pay', newId('pay'));
  const order = () => toDisplayId('order', newId('order'));
  const event = (draft: EnvelopeDraft): Envelope => ({
    ...draft,
    recorded_at: rfc3339(new Date()),
  });
  const shared = (key: string) => ({
    aggregateId: key,
    context: {
      actor: 'system:payment.gateway_recorder',
      correlationId: toDisplayId('req', newId('req')),
      isSynthetic: true,
    },
  });

  it('posts a capture as a receivable, a refund before any invoice out of deferred revenue, and a settlement into the bank, each once', async () => {
    const intent = pay();
    const capture = event(
      PaymentCaptured.create({
        ...shared(intent),
        payload: {
          order_ref: order(),
          currency_code: 'INR',
          captured_minor: '200000',
          method: 'upi',
          captured_at: rfc3339(new Date()),
        },
      }),
    );
    expect(await money(deps()).handle(capture)).toBe('handled');
    expect(await money(deps()).handle(capture)).toBe('duplicate');
    expect(await linesOf(capture.event_id)).toEqual(['1100 debit 200000', '2400 credit 200000']);
    const refund = event(
      RefundCompleted.create({
        ...shared(intent),
        payload: {
          order_ref: order(),
          refund_ref: newUuidV7(),
          currency_code: 'INR',
          refunded_minor: '50000',
          reason_code: 'REFUND.QC_FAILED',
          credit_note_ref: null,
          completed_at: rfc3339(new Date()),
        },
      }),
    );
    await money(deps()).handle(refund);
    expect(await linesOf(refund.event_id)).toEqual(['2400 debit 50000', '1100 credit 50000']);
    const settlement = event(
      SettlementReconciled.create({
        ...shared(toDisplayId('pay', newId('pay'))),
        payload: {
          settlement_ref: newUuidV7(),
          gateway: 'stand_in',
          settled_on: '2027-01-05',
          currency_code: 'INR',
          gross_minor: '150000',
          fee_minor: '4000',
          tax_on_fee_minor: '720',
          net_minor: '145280',
          reconciled_at: rfc3339(new Date()),
        },
      }),
    );
    await money(deps()).handle(settlement);
    expect(await linesOf(settlement.event_id)).toEqual([
      '1000 debit 145280',
      '6200 debit 4720',
      '1100 credit 150000',
    ]);
  });

  it('parks a refund through a credit note, which is not built, rather than marking it done', async () => {
    const refund = event(
      RefundCompleted.create({
        ...shared(pay()),
        payload: {
          order_ref: order(),
          refund_ref: newUuidV7(),
          currency_code: 'INR',
          refunded_minor: '1000',
          reason_code: 'REFUND.RETURN',
          credit_note_ref: newUuidV7(),
          completed_at: rfc3339(new Date()),
        },
      }),
    );
    await expect(money(deps()).handle(refund)).rejects.toMatchObject({
      code: 'LEDGER.CREDIT_NOTE_REFUND',
    });
    expect(await linesOf(refund.event_id)).toEqual([]);
  });
});

describe('postings driven by events (2.27)', () => {
  it('moves an invoice’s tax to 2200, once, and its credit note takes it back', async () => {
    const one = invoiced();
    const posting = invoicing(deps());
    const from = await lastSent();
    expect(await posting.handle(one.event)).toBe('handled');
    expect(await posting.handle(one.event)).toBe('duplicate');
    expect(await linesOf(one.event.event_id)).toEqual(['2400 debit 9524', '2200 credit 9524']);
    const note = credited(one);
    expect(await posting.handle(note)).toBe('handled');
    expect(await linesOf(note.event_id)).toEqual(['2400 credit 9524', '2200 debit 9524']);
    const [reversal] = await sql(
      `SELECT reverses_posting_id, reversal_reason_code FROM app.posting WHERE event_id = $1`,
      [note.event_id],
    );
    expect(reversal).toEqual({
      reverses_posting_id: one.invoice,
      reversal_reason_code: 'INVOICE.CREDITED',
    });
    const recorded = await sent('PostingRecorded', from);
    expect(recorded.map((event) => PostingRecorded.read(event).source_event_type)).toEqual([
      'InvoiceIssued',
      'CreditNoteIssued',
    ]);
    expect(recorded.map(({ aggregate_id: key }) => key)).toEqual([
      one.event.aggregate_id,
      one.event.aggregate_id,
    ]);
    const audits = await sent('AuditRecorded', from);
    expect(audits.map(({ actor, payload }) => [actor, payload['entity_type']])).toEqual([
      ['system:ledger.recorder', 'posting'],
      ['system:ledger.recorder', 'posting'],
    ]);
  });

  it('posts a company’s from 2100, nothing for an invoice free of tax, and waits for an invoice', async () => {
    const posting = invoicing(deps());
    const company = invoiced({ kind: 'corporate' });
    await posting.handle(company.event);
    expect(await linesOf(company.event.event_id)).toEqual(['2100 debit 9524', '2200 credit 9524']);
    const free = invoiced({ tax: '0' });
    expect(await posting.handle(free.event)).toBe('handled');
    expect(await linesOf(free.event.event_id)).toEqual([]);
    expect(await posting.handle(credited(free, '0'))).toBe('handled');
    const early = credited(invoiced());
    expect(await codeOf(posting.handle(early))).toBe('LEDGER.INVOICE_NOT_POSTED');
    expect(
      await sql('SELECT 1 FROM app.processed_event WHERE event_id = $1', [early.event_id]),
    ).toEqual([]);
  });

  it('on delivery recognises revenue and cost, and schedules each maker for the seventh day', async () => {
    const maker = toDisplayId('artisan', newId('artisan'));
    const first = agreed(110_500n, maker);
    const second = agreed(20_000n, maker);
    const other = agreed(30_000n);
    // 00:30 in India on the 2nd, still the 1st in UTC: India's day counts, so it is due on the 9th.
    const at = new Date('2026-12-01T19:00:00.000Z');
    const event = deliveredAt(at, [first.piece, second.piece, other.piece]);
    const from = await lastSent();
    expect(await delivery(deps()).handle(event)).toBe('handled');
    expect(await delivery(deps()).handle(event)).toBe('duplicate');
    const lines = await linesOf(event.event_id);
    expect(lines.slice(0, 3)).toEqual([
      '2400 debit 190476',
      '4000 credit 190476',
      '5000 debit 160500',
    ]);
    expect(lines.slice(3).toSorted()).toEqual(
      ['2000 credit 110500', '2000 credit 20000', '2000 credit 30000'].toSorted(),
    );
    const account = await desk().artisanAccount(founder, maker);
    expect(account).toMatchObject({ owedMinor: 130_500n, advancesMinor: 0n, paidMinor: 0n });
    expect(
      account.payouts
        .map(({ piece, amountMinor, dueOn, state }) => [piece, amountMinor, dueOn, state])
        .toSorted(),
    ).toEqual(
      [
        [first.piece, 110_500n, '2026-12-09', 'scheduled'],
        [second.piece, 20_000n, '2026-12-09', 'scheduled'],
      ].toSorted(),
    );
    const scheduled = await sent('PayoutScheduled', from);
    expect(scheduled.map((one) => PayoutScheduled.read(one).due_on)).toEqual([
      '2026-12-09',
      '2026-12-09',
      '2026-12-09',
    ]);
    expect(scheduled.map(({ aggregate_id: key }) => key.startsWith('po_'))).toEqual([
      true,
      true,
      true,
    ]);
    const lineMakers = await sql(
      `SELECT l.counterparty_ref FROM app.posting p JOIN app.posting_line l USING (posting_id)
        WHERE p.event_id = $1 AND l.account_code = '2000' ORDER BY 1`,
      [event.event_id],
    );
    expect(lineMakers.map(({ counterparty_ref: id }) => id)).toEqual(
      [
        fromDisplayId('artisan', maker),
        fromDisplayId('artisan', maker),
        fromDisplayId('artisan', other.artisan),
      ].toSorted(),
    );
  });

  it('pays a piece once in its life, and posts nothing for a delivery it cannot pay', async () => {
    const { piece } = agreed();
    await delivery(deps()).handle(deliveredAt(DAY, [piece]));
    const again = deliveredAt(DAY, [piece], '1000');
    expect(await delivery(deps()).handle(again)).toBe('handled');
    expect(await linesOf(again.event_id)).toEqual(['2400 debit 1000', '4000 credit 1000']);
    const unknown = toDisplayId('piece', newId('piece'));
    const blocked = deliveredAt(DAY, [unknown]);
    expect(await codeOf(delivery(deps()).handle(blocked))).toBe('LEDGER.NO_TERMS');
    expect(await linesOf(blocked.event_id)).toEqual([]);
    expect(termsAsked.at(-1)).toEqual([unknown]);
  });

  it('in production posts no test account’s event', async () => {
    const live = deps({ production: true });
    const { piece } = agreed();
    const event = deliveredAt(DAY, [piece]);
    expect(await delivery(live).handle(event)).toBe('handled');
    expect(await linesOf(event.event_id)).toEqual([]);
    expect(termsAsked).toEqual([]);
    const invoice = invoiced();
    await invoicing(live).handle(invoice.event);
    expect(await linesOf(invoice.event.event_id)).toEqual([]);
    const realInvoice = invoiced({ synthetic: false });
    await invoicing(live).handle(realInvoice.event);
    expect(await linesOf(realInvoice.event.event_id)).toHaveLength(2);
  });
});

describe('a posting (2.27; DM-03 §04, §05)', () => {
  it('is refused by name when it does not balance, and nothing is written', async () => {
    const event = newUuidV7();
    const authority = systemAuthority('system:ledger.recorder', 'payout.record', {
      correlationId: founder.correlationId,
      isSynthetic: true,
    });
    const unbalanced = transaction(pool, { isolation: 'SERIALIZABLE' }, (tx) =>
      post(tx, authority, {
        event,
        eventType: 'ReserveMoved',
        source: 'SVC-13',
        narrative: 'A synthetic unbalanced posting',
        entries: [
          { account: '1010', side: 'debit', amountMinor: 2n },
          { account: '1000', side: 'credit', amountMinor: 1n },
        ],
        occurredAt: clock,
        key: founder.actor,
      }),
    );
    expect(await codeOf(unbalanced)).toBe('LEDGER.UNBALANCED');
    expect(await linesOf(event)).toEqual([]);
  });
});

describe('the manual rail (2.28 to 2.30)', () => {
  it('pays a due payout: one founder approves, the other pays and records the bank’s reference', async () => {
    const { piece, artisan } = agreed(110_500n);
    await delivery(deps()).handle(deliveredAt(new Date(DAY.getTime() - 8 * 24 * HOUR), [piece]));
    const payout = await payoutOf(piece);
    expect((await desk().openPayouts(founder)).map((one) => one.payout)).toContain(payout);
    expect(await desk().approvePayout(founder, payout)).toMatchObject({
      state: 'approved',
      approvedBy: founder.actor,
    });
    expect(await desk().approvePayout(otherFounder, payout)).toMatchObject({
      approvedBy: founder.actor,
    });
    expect(await codeOf(desk().startPayout(founder, { payout, attempt: newUuidV7() }))).toBe(
      'LEDGER.SAME_PERSON',
    );
    const attempt = newUuidV7();
    expect(await desk().startPayout(otherFounder, { payout, attempt })).toMatchObject({
      state: 'releasing',
      attempts: 1,
    });
    expect((await desk().startPayout(otherFounder, { payout, attempt })).attempts).toBe(1);
    expect(await codeOf(desk().startPayout(otherFounder, { payout, attempt: newUuidV7() }))).toBe(
      'LEDGER.WRONG_STATE',
    );
    const paying = { payout, attemptNo: 1, bankReference: ' utr-sample-0001 ' };
    expect(await codeOf(desk().recordPaid(otherFounder, paying))).toBe('LEDGER.RESERVE_SHORT');
    await fund(100_000n);
    expect(await codeOf(desk().recordPaid(otherFounder, paying))).toBe('LEDGER.RESERVE_SHORT');
    await fund(10_500n);
    expect(await codeOf(desk().recordPaid(founder, paying))).toBe('LEDGER.SAME_PERSON');
    const from = await lastSent();
    clock = new Date(DAY.getTime() + HOUR);
    const paid = await desk().recordPaid(otherFounder, paying);
    expect(paid).toMatchObject({
      state: 'paid',
      paidAt: clock,
      releasedBy: otherFounder.actor,
      bankReference: 'UTR-SAMPLE-0001',
      amountMinor: 110_500n,
    });
    expect(await desk().recordPaid(otherFounder, paying)).toEqual(paid);
    expect(await codeOf(desk().recordPaid(founder, paying))).toBe('LEDGER.SAME_PERSON');
    expect(
      await codeOf(
        desk().recordPaid(otherFounder, { payout, attemptNo: 1, bankReference: 'UTR-OTHER-1' }),
      ),
    ).toBe('LEDGER.WRONG_STATE');
    expect(await balance()).toBe(0n);
    expect(await desk().artisanAccount(founder, artisan)).toMatchObject({
      owedMinor: 0n,
      paidMinor: 110_500n,
    });
    const [released] = await sent('PayoutReleased', from);
    if (released === undefined) throw new Error('not published');
    expect([released.aggregate_id, PayoutReleased.read(released)]).toEqual([
      payout,
      {
        artisan_ref: artisan,
        piece_ref: piece,
        order_ref: paid.order,
        currency_code: 'INR',
        gross_minor: '110500',
        advance_netted_minor: '0',
        net_minor: '110500',
        released_at: rfc3339(clock),
      },
    ]);
    expect(JSON.stringify(await sent('AuditRecorded', from))).not.toContain('UTR-SAMPLE');
    const [entry] = await sql(
      `SELECT p.event_type FROM app.posting p JOIN app.reserve_movement m USING (posting_id)
        WHERE m.payout_id = (SELECT payout_id FROM app.payout WHERE display_id = $1)`,
      [payout],
    );
    expect(entry).toEqual({ event_type: 'PayoutReleased' });
    const reserve = await desk().reserve(founder);
    expect(reserve.movements[0]).toMatchObject({
      direction: 'release',
      payout,
      amountMinor: 110_500n,
    });
  });

  it('shows each maker balance once, scopes the books and counts the India month of payment', async () => {
    const { artisan, payout } = await started(100_100n);
    const second = agreed(22_300n, artisan);
    const another = agreed(9_900n);
    await delivery(deps()).handle(deliveredAt(DAY, [second.piece, another.piece]));
    const balances = async () =>
      (await desk().makerBalances(founder)).filter((row) => row.artisan === artisan);
    expect(await balances()).toEqual([
      {
        artisan,
        owedMinor: 122_400n,
        advancesMinor: 0n,
        paidMinor: 0n,
        monthPaidMinor: 0n,
        monthCount: 0,
      },
    ]);
    expect(asked.at(-1)?.permission).toBe('payout.view');
    expect((await desk().makerBalances(real)).map((row) => row.artisan)).not.toContain(artisan);
    denied = 'payout.view';
    await expect(balances()).rejects.toThrow();
    denied = undefined;
    await fund(122_400n);
    clock = new Date('2026-12-31T18:29:59.999Z');
    await desk().recordPaid(otherFounder, {
      payout,
      attemptNo: 1,
      bankReference: 'SYNTH-DECEMBER',
    });
    const next = await payoutOf(second.piece);
    await desk().approvePayout(founder, next);
    await desk().startPayout(otherFounder, { payout: next, attempt: newUuidV7() });
    clock = new Date('2026-12-31T18:30:00.000Z');
    await desk().recordPaid(otherFounder, {
      payout: next,
      attemptNo: 1,
      bankReference: 'SYNTH-JANUARY',
    });
    expect(await balances()).toEqual([
      {
        artisan,
        owedMinor: 0n,
        advancesMinor: 0n,
        paidMinor: 122_400n,
        monthPaidMinor: 22_300n,
        monthCount: 1,
      },
    ]);
    clock = DAY;
    expect(await balances()).toMatchObject([{ artisan, monthPaidMinor: 100_100n, monthCount: 1 }]);
    const makers = await desk().makerBalances(founder);
    expect(makers.find((row) => row.artisan === another.artisan)).toMatchObject({
      owedMinor: 9_900n,
      monthCount: 0,
    });
  });

  it('pays nothing before its day, and records a failure so that it can be tried again', async () => {
    const { piece } = agreed(20_000n);
    await delivery(deps()).handle(deliveredAt(DAY, [piece]));
    const payout = await payoutOf(piece);
    await desk().approvePayout(founder, payout);
    expect(await codeOf(desk().startPayout(otherFounder, { payout, attempt: newUuidV7() }))).toBe(
      'LEDGER.NOT_DUE',
    );
    // The seventh India day, at its first minute.
    clock = new Date('2026-12-20T18:30:00.000Z');
    const firstAttempt = newUuidV7();
    await desk().startPayout(otherFounder, { payout, attempt: firstAttempt });
    expect(await codeOf(desk().startPayout(founder, { payout, attempt: firstAttempt }))).toBe(
      'LEDGER.SAME_PERSON',
    );
    const from = await lastSent();
    expect(
      await codeOf(
        desk().recordFailed(founder, { payout, attemptNo: 1, failure: 'bad_beneficiary' }),
      ),
    ).toBe('LEDGER.SAME_PERSON');
    expect((await desk().openPayouts(founder)).find((row) => row.payout === payout)?.state).toBe(
      'releasing',
    );
    expect(await sent('PayoutFailed', from)).toEqual([]);
    expect(
      await desk().recordFailed(otherFounder, { payout, attemptNo: 1, failure: 'bad_beneficiary' }),
    ).toMatchObject({
      state: 'failed',
      reasonCode: 'PAYOUT.BAD_BENEFICIARY',
    });
    const [failed] = await sent('PayoutFailed', from);
    expect(failed === undefined ? null : PayoutFailed.read(failed)).toMatchObject({
      attempt_no: 1,
      failure_class: 'bad_beneficiary',
      amount_minor: '20000',
    });
    expect(
      await codeOf(
        desk().recordFailed(otherFounder, { payout, attemptNo: 1, failure: 'bad_beneficiary' }),
      ),
    ).toBe('LEDGER.WRONG_STATE');
    expect(
      await codeOf(
        desk().recordFailed(otherFounder, { payout, attemptNo: 1, failure: 'lost' as never }),
      ),
    ).toBe('LEDGER.BAD_ENTRY');
    expect(
      (await desk().startPayout(otherFounder, { payout, attempt: newUuidV7() })).attempts,
    ).toBe(2);
    await fund(20_000n);
    const beforeRetry = await lastSent();
    expect(await codeOf(desk().startPayout(otherFounder, { payout, attempt: firstAttempt }))).toBe(
      'LEDGER.WRONG_STATE',
    );
    expect(
      await codeOf(
        desk().recordFailed(otherFounder, { payout, attemptNo: 1, failure: 'rail_declined' }),
      ),
    ).toBe('LEDGER.WRONG_STATE');
    expect(
      await codeOf(
        desk().recordPaid(otherFounder, { payout, attemptNo: 1, bankReference: 'STALE-SAMPLE' }),
      ),
    ).toBe('LEDGER.WRONG_STATE');
    expect(await sent('PayoutFailed', beforeRetry)).toEqual([]);
    expect(await sent('PayoutReleased', beforeRetry)).toEqual([]);
    expect(
      (
        await desk().recordPaid(otherFounder, {
          payout,
          attemptNo: 2,
          bankReference: 'UTR-SAMPLE-2',
        })
      ).state,
    ).toBe('paid');
  });

  it('lets one of two payouts at once take the last of the reserve', async () => {
    const one = await started(60_000n);
    const two = await started(60_000n);
    await fund(100_000n);
    const results = await Promise.all(
      [one, two].map(({ payout }) =>
        codeOf(
          desk().recordPaid(otherFounder, {
            payout,
            attemptNo: 1,
            bankReference: `UTR-${payout.slice(3, 12)}`,
          }),
        ),
      ),
    );
    expect(results.toSorted()).toEqual(['LEDGER.RESERVE_SHORT', 'no refusal']);
    expect(await balance()).toBe(40_000n);
  });

  it('moves the reserve by hand, once for each movement, never below nothing', async () => {
    const movement = newUuidV7();
    const opening = {
      movement,
      direction: 'fund',
      amountMinor: 5_000n,
      reason: 'opening_balance',
    } as const;
    expect((await desk().moveReserve(founder, opening)).balanceMinor).toBe(5_000n);
    expect((await desk().moveReserve(founder, opening)).balanceMinor).toBe(5_000n);
    expect(await codeOf(desk().moveReserve(founder, { ...opening, amountMinor: 6_000n }))).toBe(
      'LEDGER.CONFLICT',
    );
    const out = {
      movement: newUuidV7(),
      direction: 'release',
      amountMinor: 5_001n,
      reason: 'correction',
    } as const;
    expect(await codeOf(desk().moveReserve(founder, out))).toBe('LEDGER.RESERVE_SHORT');
    for (const bad of [
      { ...opening, movement: newUuidV7(), direction: 'release' as const },
      { ...opening, movement: newUuidV7(), amountMinor: 0n },
      { ...opening, movement: newUuidV7(), amountMinor: 1_000_000_001n },
      { ...opening, movement: newUuidV7(), reason: 'payout_release' as never },
      { ...opening, movement: 'x' },
    ]) {
      expect(await codeOf(desk().moveReserve(founder, bad))).toBe('LEDGER.BAD_ENTRY');
    }
    expect(await linesOf(movement)).toEqual(['1010 debit 5000', '1000 credit 5000']);
    expect(
      asked
        .filter(({ permission }) => permission === 'payout.reserve.adjust')
        .every((one) => one.stepUp),
    ).toBe(true);
  });

  it('keeps the single reserve and the whole books within the deployment', async () => {
    const live = desk({ production: true });
    for (const [book, caller] of [
      [live, founder],
      [desk(), real],
    ] as const) {
      for (const read of [book.reserve, book.trialBalances, book.accounts]) {
        await expect(read(caller)).rejects.toThrow('LEDGER.BOOKS_ENVIRONMENT');
      }
    }
    await expect(live.accounts(real)).resolves.toHaveLength(23);
    const before = await balance();
    await expect(
      desk().moveReserve(real, {
        movement: newUuidV7(),
        direction: 'fund',
        amountMinor: 1n,
        reason: 'correction',
      }),
    ).rejects.toThrow('LEDGER.BOOKS_ENVIRONMENT');
    expect(await balance()).toBe(before);
  });

  it('asks for the permission of each act, and in production lets a test account only look', async () => {
    const { payout } = await started(10_000n);
    const acts: [Permission, () => Promise<unknown>][] = [
      ['payout.view', () => desk().openPayouts(founder)],
      ['payout.release', () => desk().approvePayout(founder, payout)],
      [
        'payout.release',
        () => desk().recordPaid(otherFounder, { payout, attemptNo: 1, bankReference: 'UTR-X-1' }),
      ],
      [
        'payout.release',
        () => desk().recordFailed(otherFounder, { payout, attemptNo: 1, failure: 'rail_declined' }),
      ],
      ['payout.reserve.view', () => desk().reserve(founder)],
      ['payout.reserve.adjust', () => fund(1n)],
      ['payout.view', () => desk().trialBalances(founder)],
      ['payout.view', () => desk().accounts(founder)],
    ];
    for (const [permission, act] of acts) {
      denied = permission;
      await expect(act()).rejects.toThrow(NotPermitted);
    }
    denied = undefined;
    const live = desk({ production: true });
    expect(
      await codeOf(
        live.recordPaid(otherFounder, { payout, attemptNo: 1, bankReference: 'UTR-X-1' }),
      ),
    ).toBe('LEDGER.TEST_ACCOUNT');
    expect(await live.openPayouts(founder)).not.toEqual([]);
    // Each kind of account sees its own.
    expect((await desk().openPayouts(real)).map((one) => one.payout)).not.toContain(payout);
    expect(await codeOf(desk().approvePayout(real, payout))).toBe('LEDGER.UNKNOWN_PAYOUT');
  });
});

/** Earlier tests' payouts, unpaid, would make every reserve short. */
const closeOpenPayouts = () =>
  sql(`UPDATE app.payout SET state = 'cancelled', state_reason_code = 'PAYOUT.TEST'
        WHERE state IN ('scheduled', 'approved', 'releasing')`);

describe('the daily trial balance (2.31)', () => {
  it('proves the books once a day, and says when the chain is broken', async () => {
    clock = new Date('2027-01-05T06:00:00.000Z');
    await closeOpenPayouts();
    const first = await trialBalance(deps());
    expect(first).toMatchObject({ day: '2027-01-05', again: false });
    expect(first.proof.debit).toBe(first.proof.credit);
    expect(first.proof.chainVerified).toBe(true);
    expect((await trialBalance(deps())).again).toBe(true);
    const [run] = await desk().trialBalances(founder);
    expect(run).toMatchObject({ businessDate: '2027-01-05', balanced: true, chainVerified: true });
    expect(alarms).toEqual([]);
    // Somebody with the owner's powers rewrites a narrative: the totals still agree.
    await sql('ALTER TABLE app.posting DISABLE TRIGGER posting_ao');
    await sql(`UPDATE app.posting SET narrative = narrative || '.' WHERE posting_seq = 2`);
    await sql('ALTER TABLE app.posting ENABLE ALWAYS TRIGGER posting_ao');
    clock = new Date('2027-01-06T06:00:00.000Z');
    const broken = await trialBalance(deps());
    expect(broken.proof.chainVerified).toBe(false);
    expect((await desk().trialBalances(founder))[0]).toMatchObject({ balanced: false });
    expect(alarms).toEqual([
      ['ledger.trial_balance_unbalanced', { day: '2027-01-06', chain: 'broken' }],
    ]);
    await sql('ALTER TABLE app.posting DISABLE TRIGGER posting_ao');
    await sql(`UPDATE app.posting SET narrative = left(narrative, -1) WHERE posting_seq = 2`);
    await sql('ALTER TABLE app.posting ENABLE ALWAYS TRIGGER posting_ao');
  });

  it('forecasts a short reserve fourteen days ahead, keyed by the first payout it falls short of', async () => {
    clock = new Date('2027-02-01T06:00:00.000Z');
    await closeOpenPayouts();
    const early = agreed(30_000n);
    const late = agreed(50_000n);
    await delivery(deps()).handle(deliveredAt(new Date('2027-01-28T06:00:00.000Z'), [early.piece]));
    await delivery(deps()).handle(deliveredAt(new Date('2027-01-30T06:00:00.000Z'), [late.piece]));
    await fund(40_000n);
    const from = await lastSent();
    const result = await trialBalance(deps());
    expect(result.shortOn).toBe('2027-02-06');
    const [forecast] = await sent('ReserveShortfallForecast', from);
    if (forecast === undefined) throw new Error('no forecast');
    expect([forecast.aggregate_id, ReserveShortfallForecast.read(forecast)]).toEqual([
      await payoutOf(late.piece),
      {
        as_of: '2027-02-01',
        balance_minor: '40000',
        due_minor: '80000',
        coverage_bp: 5000,
        first_short_on: '2027-02-06',
      },
    ]);
    expect(alarms).toEqual([['ledger.reserve_short', { day: '2027-02-01', first: '2027-02-06' }]]);
    expect(await desk().reserve(founder)).toMatchObject({ dueMinor: 80_000n, coverageBp: 5000 });
  });

  it('starts as a module: its contract, its consumers, its daily job', async () => {
    if (database === undefined) throw new Error('no database');
    const { host, port } = database.connection(DATABASE, 'kalakar_ledger_app');
    const contracts = new ContractRegistry();
    const running = await LEDGER.start({
      env: {
        KALAKAR_ENV: 'test',
        KLK_PG_HOST: host,
        KLK_PG_PORT: port.toString(),
        KLK_PG_TRUST: 'true',
      },
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    try {
      expect(contracts.resolve(LEDGER_DESK)).toBeDefined();
      expect(running.consumers?.map(({ group }) => group)).toEqual([
        'ledger.invoice',
        'ledger.delivery',
        'ledger.payment',
      ]);
      expect(running.jobs?.map(({ name, every }) => [name, every])).toEqual([
        ['ledger.trial_balance', { kind: 'daily', hour: 0, minute: 30 }],
      ]);
      await running.health?.[0]?.check();
    } finally {
      await running.stop?.();
    }
  });
});
