import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  PAYMENT_DESK,
  type InvoiceSeries,
  type NewInvoice,
  type NewInvoiceLine,
} from '@kalakar/contracts';
import { createPool, transaction, type Pool } from '@kalakar/db';
import { CreditNoteIssued, InvoiceIssued, type Envelope } from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type AccessRequest,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { invoices } from '../../src/application/invoices.js';
import { PAYMENT } from '../../src/index.js';

// The invoice register (tasks 2.23 to 2.25; DM-04 §05 to §08). Every rate, HSN code, GSTIN, piece and
// price is invented (§B14): no figure here is a real one.
const DATABASE = 'kalakar_payment';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const clerk = person();
/** Not a test account. */
const real = person();
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
let database: TestPostgres | undefined;
let pool: Pool;

/** India's 14 December 2026, 11:30. */
const DAY = new Date('2026-12-14T06:00:00.000Z');
let clock = DAY;

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission } = request;
    if (permission === denied) {
      return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    }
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
        elevation:
          permission === 'order.invoice.credit'
            ? { kind: 'step_up', elevationId: newUuidV7() }
            : { kind: 'none' },
      },
    });
  },
};
const desk = (over: { production?: boolean; now?: () => Date } = {}) =>
  invoices({ pool, access: () => access, production: false, now: () => clock, ...over });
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
const env = () => {
  if (database === undefined) throw new Error('no database');
  const { host, port } = database.connection(DATABASE, 'kalakar_payment_app');
  return {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: host,
    KLK_PG_PORT: port.toString(),
    KLK_PG_TRUST: 'true',
  };
};

/** Labelled samples from chapter 99, which no object has. */
const SAMPLE = '9901';
const SAME_RATE = '9902';
const OTHER_RATE = '9903';
const WITH_CESS = '9904';
const FREE = '9905';
const CONFIRMED = '9906';

const line = (over: Partial<NewInvoiceLine> = {}): NewInvoiceLine => ({
  piece: toDisplayId('piece', newId('piece')),
  description: 'Sample piece (placeholder)',
  hsn: SAMPLE,
  quantity: 1,
  grossMinor: 200_000n,
  ...over,
});
const consumer = (over: Partial<NewInvoice> = {}): NewInvoice => ({
  invoice: newUuidV7(),
  buyer: { kind: 'consumer', order: toDisplayId('order', newId('order')) },
  placeOfSupply: '02',
  lines: [line()],
  ...over,
});
const firm = () => ({
  kind: 'corporate' as const,
  order: toDisplayId('corpord', newId('corpord')),
  gstin: '02ABCDE1234F1Z5',
  poReference: 'SAMPLE-PO-1',
});
const company = (over: Partial<NewInvoice> = {}): NewInvoice =>
  consumer({ buyer: firm(), ...over });

const next = async (series: InvoiceSeries, year = '26-27'): Promise<number> => {
  const [row] = await sql(
    `SELECT next_value::int AS n FROM app.series_counter
      WHERE series = $1 AND financial_year = $2`,
    [series, year],
  );
  return Number(row?.['n']);
};
const lastSent = async (): Promise<number> => {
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

async function untilWaiting(count: number): Promise<void> {
  for (let blocked = 0; blocked < count;) {
    const [row] = await sql(
      `SELECT count(*)::int AS n FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    blocked = Number(row?.['n']);
  }
}
/** Holds a series' counters while `work` starts, until so many transactions wait for a lock. */
async function whileHeld<T>(
  series: InvoiceSeries,
  waiting: number,
  work: () => Promise<T>,
): Promise<T> {
  const held = Promise.withResolvers<undefined>();
  // Started from out here: a transaction may not begin inside another.
  const started = held.promise.then(work);
  await transaction(pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query('SELECT 1 FROM app.series_counter WHERE series = $1 FOR UPDATE', [series]);
    held.resolve(undefined);
    await untilWaiting(waiting);
  });
  return started;
}

beforeAll(async () => {
  database = await startPostgres(['DM-04']);
  pool = createPool({ ...database.connection(DATABASE, 'kalakar_payment_app'), max: 8 });
  const seed = async () => {
    await PAYMENT.seed?.({ env: env(), auditActions: [] });
  };
  await seed();
  await sql(
    `UPDATE app.series_counter SET next_value = 5
      WHERE series = 'B2B' AND financial_year = '26-27'`,
  );
  await seed();
  for (const [code, bp, cess, from, to, confirmed] of [
    [SAMPLE, 400, 0, '2026-04-01', '2027-04-01', false],
    [SAMPLE, 700, 0, '2027-04-01', null, false],
    [SAME_RATE, 400, 0, '2026-04-01', null, false],
    [OTHER_RATE, 900, 0, '2026-04-01', null, false],
    [WITH_CESS, 400, 100, '2026-04-01', null, false],
    [FREE, 0, 0, '2026-04-01', null, false],
    [CONFIRMED, 400, 0, '2026-04-01', null, true],
  ] as const) {
    await sql(
      `INSERT INTO app.hsn_rate (hsn_rate_id, hsn_code, description, rate_bp, cess_bp,
         effective_from, effective_to, confirmed_by_ca) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [newUuidV7(), code, `Sample rate ${code} (placeholder)`, bp, cess, from, to, confirmed],
    );
  }
}, 180_000);
afterAll(async () => {
  await pool.end();
  await database?.stop();
});
beforeEach(() => {
  asked = [];
  denied = undefined;
  clock = DAY;
});

describe('gapless numbers (2.23; DM-04 §06)', () => {
  it('seeds twelve years of counters, and a seed run again sets none back', async () => {
    const rows = await sql(
      `SELECT series, min(financial_year) AS first, max(financial_year) AS last, count(*)::int AS n
         FROM app.series_counter GROUP BY series ORDER BY series`,
    );
    expect(rows).toEqual(
      ['B2B', 'B2C', 'CN_B2B', 'CN_B2C'].map((series) => ({
        series,
        first: '26-27',
        last: '37-38',
        n: 12,
      })),
    );
    expect(await next('B2B')).toBe(5);
  });

  it('numbers each series by itself', async () => {
    const before = await next('B2C');
    const first = await desk().issueInvoice(clerk, consumer());
    const second = await desk().issueInvoice(clerk, consumer());
    expect(first).toMatchObject({
      series: 'B2C',
      financialYear: '26-27',
      serial: BigInt(before),
      number: `KLK/B2C/26-27/${before.toString()}`,
      issuedAt: DAY,
    });
    expect(second.serial).toBe(first.serial + 1n);
    const other = await desk().issueInvoice(clerk, company());
    expect(other).toMatchObject({ series: 'B2B', serial: 5n, number: 'KLK/B2B/26-27/5' });
  });

  it('gives the number back when the invoice is refused after it was taken', async () => {
    const before = await next('B2C');
    const refused = consumer({ lines: [line({ hsn: '9999' })] });
    expect(await codeOf(desk().issueInvoice(clerk, refused))).toBe('PAYMENT.NO_RATE_IN_FORCE');
    expect(await next('B2C')).toBe(before);
    expect((await desk().issueInvoice(clerk, consumer())).serial).toBe(BigInt(before));
  });

  it('gives people at once numbers in a row, the later never dated earlier', async () => {
    const before = await next('B2C');
    let ticks = 0;
    const now = () => new Date(DAY.getTime() + (ticks += 1) * 1000);
    const made = await whileHeld('B2C', 3, () =>
      Promise.all([1, 2, 3].map(() => desk({ now }).issueInvoice(clerk, consumer()))),
    );
    const inOrder = made.toSorted((a, b) => Number(a.serial - b.serial));
    expect(inOrder.map(({ serial }) => Number(serial))).toEqual([before, before + 1, before + 2]);
    // Three asked the time as they came; what is printed was asked once the number was theirs.
    expect(inOrder.map(({ issuedAt }) => (issuedAt.getTime() - DAY.getTime()) / 1000)).toEqual([
      4, 5, 6,
    ]);
  });

  it('starts again at one on 1 April in India, at the rate in force that day', async () => {
    clock = new Date('2027-03-31T18:29:00.000Z');
    const last = await desk().issueInvoice(clerk, consumer());
    clock = new Date('2027-03-31T18:30:00.000Z');
    const first = await desk().issueInvoice(clerk, consumer());
    expect(last).toMatchObject({ financialYear: '26-27', rateBp: 400 });
    expect(first).toMatchObject({ financialYear: '27-28', serial: 1n, rateBp: 700 });
    expect(first.number).toBe('KLK/B2C/27-28/1');
  });

  it('keeps a number in the year it was counted in when the wait crosses midnight', async () => {
    const before = new Date('2028-03-31T18:29:59.000Z');
    const times = [before, new Date('2028-03-31T18:30:01.000Z')];
    const now = () => times.shift() ?? DAY;
    const made = await desk({ now }).issueInvoice(clerk, consumer());
    expect(made).toMatchObject({ financialYear: '27-28', issuedAt: before });
  });

  it('stops by name at the last number Rule 46 allows, and where no counter is', async () => {
    clock = new Date('2030-06-01T06:00:00.000Z');
    await sql(
      `UPDATE app.series_counter SET next_value = 99
        WHERE series = 'B2C' AND financial_year = '30-31'`,
    );
    expect((await desk().issueInvoice(clerk, consumer())).number).toBe('KLK/B2C/30-31/99');
    expect(await codeOf(desk().issueInvoice(clerk, consumer()))).toBe('PAYMENT.SERIES_FULL');
    expect(await next('B2C', '30-31')).toBe(100);
    clock = new Date('2060-06-01T06:00:00.000Z');
    expect(await codeOf(desk().issueInvoice(clerk, consumer()))).toBe('PAYMENT.NO_COUNTER');
  });
});

describe('an invoice (2.24; DM-04 §05 to §07)', () => {
  it('takes the tax out of what was charged, and its lines add up to the paisa', async () => {
    const lines = [
      line({ grossMinor: 33_333n }),
      line({ grossMinor: 33_333n, hsn: SAME_RATE }),
      line({ piece: null, description: 'Sample wrapping', quantity: 3, grossMinor: 101n }),
    ];
    const made = await desk().issueInvoice(clerk, consumer({ lines }));
    // round_half_up(66767 × 400 ÷ 10400) = 2567.96…, so 2568.
    expect(made).toMatchObject({ grossMinor: 66_767n, taxMinor: 2568n, netMinor: 64_199n });
    const total = (key: 'grossMinor' | 'taxMinor' | 'netMinor') =>
      made.lines.reduce((sum, one) => sum + one[key], 0n);
    expect([total('grossMinor'), total('taxMinor'), total('netMinor')]).toEqual([
      66_767n,
      2568n,
      64_199n,
    ]);
    expect(made.lines.map(({ piece, hsn, quantity }) => [piece, hsn, quantity])).toEqual(
      lines.map(({ piece, hsn, quantity }) => [piece, hsn, quantity]),
    );
    expect(await desk().viewInvoice(clerk, made.invoice)).toEqual(made);
    const [first] = lines;
    const { rows } = await pool.query<{ piece_ref: string }>(
      'SELECT piece_ref FROM app.invoice_line WHERE invoice_id = $1 AND line_no = 1',
      [made.invoice],
    );
    expect(rows).toEqual([{ piece_ref: fromDisplayId('piece', first?.piece ?? '') }]);
  });

  it('keeps a company’s GSTIN and purchase order, and a consumer’s neither', async () => {
    const input = company();
    const made = await desk().issueInvoice(clerk, input);
    expect(made).toMatchObject({ buyer: input.buyer, placeOfSupply: '02', creditedBy: null });
    const asking = consumer();
    expect((await desk().issueInvoice(clerk, asking)).buyer).toEqual(asking.buyer);
    const withBuyer = (over: object) =>
      codeOf(desk().issueInvoice(clerk, company({ buyer: { ...firm(), ...over } })));
    expect(await withBuyer({ gstin: '02ABCDE1234F1Z' })).toBe('PAYMENT.BAD_GSTIN');
    expect(await withBuyer({ gstin: '02abcde1234f1z5' })).toBe('PAYMENT.BAD_GSTIN');
    expect(await withBuyer({ poReference: '  ' })).toBe('PAYMENT.BAD_ENTRY');
    expect(await withBuyer({ poReference: 'P'.repeat(65) })).toBe('PAYMENT.BAD_ENTRY');
  });

  it('answers the same request with the same invoice, and refuses another with its ID', async () => {
    const one = line();
    const input = consumer({ lines: [one] });
    const made = await desk().issueInvoice(clerk, input);
    expect(await desk().issueInvoice(clerk, input)).toEqual(made);
    expect(await next('B2C')).toBe(Number(made.serial) + 1);
    for (const changed of [
      { ...input, placeOfSupply: '03' },
      { ...input, lines: [{ ...one, grossMinor: 200_001n }] },
      { ...input, buyer: consumer().buyer },
    ]) {
      expect(await codeOf(desk().issueInvoice(clerk, changed))).toBe('PAYMENT.CONFLICT');
    }
    // Twice at the same moment: the second waits, finds the ID taken, and gets the first's.
    const twice = consumer({ lines: [line({ piece: null })] });
    const both = await whileHeld('B2C', 2, () =>
      Promise.all([1, 2].map(() => desk().issueInvoice(clerk, twice))),
    );
    expect(both[0]).toEqual(both[1]);
    expect(await next('B2C')).toBe(Number(both[0]?.serial) + 1);
  });

  it('invoices a piece once, in either series, until that invoice is credited', async () => {
    const piece = toDisplayId('piece', newId('piece'));
    const first = await desk().issueInvoice(clerk, consumer({ lines: [line({ piece })] }));
    const again = company({ lines: [line(), line({ piece })] });
    expect(await codeOf(desk().issueInvoice(clerk, again))).toBe('PAYMENT.ALREADY_INVOICED');
    await desk().creditInvoice(clerk, { creditNote: newUuidV7(), invoice: first.invoice });
    expect((await desk().issueInvoice(clerk, again)).lines).toHaveLength(2);
  });

  it('lets one of two people at once invoice a piece in two series', async () => {
    const piece = toDisplayId('piece', newId('piece'));
    const lines = [line({ piece })];
    // The two series have two counters: only the piece's own lock makes the second wait.
    const results = await whileHeld('B2C', 2, async () => {
      const first = codeOf(desk().issueInvoice(clerk, consumer({ lines })));
      await untilWaiting(1);
      return Promise.all([first, codeOf(desk().issueInvoice(clerk, company({ lines })))]);
    });
    expect(results).toEqual(['no refusal', 'PAYMENT.ALREADY_INVOICED']);
  });

  it('refuses what one document cannot hold', async () => {
    const bad = (over: Partial<NewInvoice>) => codeOf(desk().issueInvoice(clerk, consumer(over)));
    const piece = toDisplayId('piece', newId('piece'));
    expect(await bad({ lines: [line(), line({ hsn: OTHER_RATE })] })).toBe('PAYMENT.MIXED_RATES');
    const cess = 'PAYMENT.CESS_NOT_SUPPORTED';
    expect(await bad({ lines: [line({ hsn: WITH_CESS })] })).toBe(cess);
    expect(await bad({ lines: [line(), line({ hsn: WITH_CESS })] })).toBe(cess);
    expect(await bad({ lines: [line({ hsn: '12345' })] })).toBe('PAYMENT.BAD_HSN');
    expect(await bad({ lines: [line({ piece }), line({ piece })] })).toBe('PAYMENT.PIECE_TWICE');
    const corporateOrder = toDisplayId('corpord', newId('corpord'));
    for (const over of [
      { lines: [] },
      { lines: Array.from({ length: 201 }, () => line({ piece: null })) },
      { lines: [line({ quantity: 2 })] },
      { lines: [line({ piece: null, quantity: 0 })] },
      { lines: [line({ grossMinor: 0n })] },
      { lines: [line({ description: ' ' })] },
      { lines: [line({ piece: 'piece_wrong' })] },
      { placeOfSupply: 'HP' },
      { invoice: 'x' },
      { buyer: { kind: 'consumer' as const, order: corporateOrder } },
    ]) {
      expect(await bad(over)).toBe('PAYMENT.BAD_ENTRY');
    }
    const free = await desk().issueInvoice(clerk, consumer({ lines: [line({ hsn: FREE })] }));
    expect(free).toMatchObject({ taxMinor: 0n, netMinor: 200_000n, rateBp: 0 });
  });

  it('uses for a real sale only a rate the accountant confirmed', async () => {
    expect(await codeOf(desk().issueInvoice(real, consumer()))).toBe('PAYMENT.RATE_NOT_CONFIRMED');
    const made = await desk().issueInvoice(real, consumer({ lines: [line({ hsn: CONFIRMED })] }));
    expect(made.rateBp).toBe(400);
    const { rows } = await pool.query<{ is_synthetic: boolean }>(
      'SELECT is_synthetic FROM app.invoice_register WHERE invoice_id = $1',
      [made.invoice],
    );
    expect(rows).toEqual([{ is_synthetic: false }]);
    // Each kind of account sees its own only.
    const unknown = 'PAYMENT.UNKNOWN_INVOICE';
    expect(await codeOf(desk().viewInvoice(clerk, made.invoice))).toBe(unknown);
    const crediting = { creditNote: newUuidV7(), invoice: made.invoice };
    expect(await codeOf(desk().creditInvoice(clerk, crediting))).toBe(unknown);
    const listed = { series: 'B2C', financialYear: '26-27', below: null } as const;
    expect((await desk().listInvoices(real, listed)).map(({ invoice }) => invoice)).toEqual([
      made.invoice,
    ]);
  });

  it('never gives a test account a number of the real register', async () => {
    const live = desk({ production: true });
    expect(await codeOf(live.issueInvoice(clerk, consumer()))).toBe('PAYMENT.TEST_ACCOUNT');
    const crediting = { creditNote: newUuidV7(), invoice: newUuidV7() };
    expect(await codeOf(live.creditInvoice(clerk, crediting))).toBe('PAYMENT.TEST_ACCOUNT');
    expect(await live.gstRates(clerk)).not.toEqual([]);
  });
});

describe('a credit note (2.24; DM-04 §08)', () => {
  it('reverses the whole invoice in its own series, and the invoice does not change', async () => {
    const before = await next('CN_B2B');
    const original = await desk().issueInvoice(
      clerk,
      company({ lines: [line({ grossMinor: 12_345n }), line({ grossMinor: 999n })] }),
    );
    const creditNote = newUuidV7();
    clock = new Date(DAY.getTime() + 3_600_000);
    const note = await desk().creditInvoice(clerk, { creditNote, invoice: original.invoice });
    expect(note).toMatchObject({
      invoice: creditNote,
      series: 'CN_B2B',
      serial: BigInt(before),
      number: `KLK/CNB/26-27/${before.toString()}`,
      buyer: original.buyer,
      placeOfSupply: original.placeOfSupply,
      grossMinor: -original.grossMinor,
      taxMinor: -original.taxMinor,
      netMinor: -original.netMinor,
      rateBp: original.rateBp,
      reverses: original.invoice,
      creditedBy: null,
      issuedAt: clock,
    });
    expect(note.lines).toEqual(
      original.lines.map((one) => ({
        ...one,
        grossMinor: -one.grossMinor,
        taxMinor: -one.taxMinor,
        netMinor: -one.netMinor,
      })),
    );
    expect(await desk().viewInvoice(clerk, original.invoice)).toEqual({
      ...original,
      creditedBy: creditNote,
    });
    // Asked again, the same note; with another ID, refused.
    const asking = { creditNote, invoice: original.invoice };
    expect(await desk().creditInvoice(clerk, asking)).toEqual(note);
    expect(await codeOf(desk().creditInvoice(clerk, { ...asking, creditNote: newUuidV7() }))).toBe(
      'PAYMENT.ALREADY_CREDITED',
    );
    expect(await next('CN_B2B')).toBe(before + 1);
  });

  it('keeps the rate of its invoice, whatever is in force when it is issued', async () => {
    const original = await desk().issueInvoice(clerk, consumer());
    clock = new Date('2027-05-01T06:00:00.000Z');
    const crediting = { creditNote: newUuidV7(), invoice: original.invoice };
    const note = await desk().creditInvoice(clerk, crediting);
    expect(note).toMatchObject({ financialYear: '27-28', rateBp: 400, taxMinor: -7692n });
  });

  it('lets one of two people at once credit an invoice, and loses no number', async () => {
    const original = await desk().issueInvoice(clerk, consumer());
    const before = await next('CN_B2C');
    const credit = () =>
      codeOf(desk().creditInvoice(clerk, { creditNote: newUuidV7(), invoice: original.invoice }));
    const results = await whileHeld('CN_B2C', 2, () => Promise.all([credit(), credit()]));
    expect(results.toSorted()).toEqual(['PAYMENT.ALREADY_CREDITED', 'no refusal']);
    expect(await next('CN_B2C')).toBe(before + 1);
  });

  it('refuses what cannot be credited', async () => {
    const original = await desk().issueInvoice(clerk, consumer());
    const creditNote = newUuidV7();
    await desk().creditInvoice(clerk, { creditNote, invoice: original.invoice });
    const credit = (invoice: string, id: string = newUuidV7()) =>
      codeOf(desk().creditInvoice(clerk, { creditNote: id, invoice }));
    expect(await credit(creditNote)).toBe('PAYMENT.IS_CREDIT_NOTE');
    expect(await credit(newUuidV7())).toBe('PAYMENT.UNKNOWN_INVOICE');
    expect(await credit('x')).toBe('PAYMENT.UNKNOWN_INVOICE');
    expect(await credit(original.invoice, 'x')).toBe('PAYMENT.BAD_ENTRY');
    const other = await desk().issueInvoice(clerk, consumer());
    // An ID some other document already has.
    expect(await credit(other.invoice, creditNote)).toBe('PAYMENT.CONFLICT');
  });
});

describe('who may, what is recorded, what is published (2.25; DM-04 §11)', () => {
  it('asks for the permission of each act, and does nothing without it', async () => {
    const { invoice } = await desk().issueInvoice(clerk, consumer());
    const before = await next('B2C');
    const listed = { series: 'B2C', financialYear: '26-27', below: null } as const;
    const acts: [Permission, () => Promise<unknown>][] = [
      ['order.invoice.issue', () => desk().issueInvoice(clerk, consumer())],
      [
        'order.invoice.credit',
        () => desk().creditInvoice(clerk, { creditNote: newUuidV7(), invoice }),
      ],
      ['order.invoice.view', () => desk().viewInvoice(clerk, invoice)],
      ['order.invoice.view', () => desk().listInvoices(clerk, listed)],
      ['order.invoice.view', () => desk().gstRates(clerk)],
    ];
    for (const [permission, act] of acts) {
      denied = permission;
      asked = [];
      await expect(act()).rejects.toThrow(NotPermitted);
      expect(asked).toEqual([{ caller: clerk, permission }]);
    }
    denied = undefined;
    expect(await next('B2C')).toBe(before);
    expect((await desk().viewInvoice(clerk, invoice)).creditedBy).toBeNull();
  });

  it('publishes both under one key, and audits each without the buyer’s GSTIN', async () => {
    const from = await lastSent();
    const input = company();
    const original = await desk().issueInvoice(clerk, input);
    const crediting = { creditNote: newUuidV7(), invoice: original.invoice };
    const note = await desk().creditInvoice(clerk, crediting);
    const [issued] = await sent('InvoiceIssued', from);
    const [credited] = await sent('CreditNoteIssued', from);
    if (issued === undefined || credited === undefined) throw new Error('nothing was published');
    const key = toDisplayId('pay', original.invoice as Id<'pay'>);
    expect([issued.aggregate_id, credited.aggregate_id]).toEqual([key, key]);
    expect([issued.actor, issued.is_synthetic]).toEqual([clerk.actor, true]);
    const shared = {
      financial_year: '26-27',
      order_ref: input.buyer.order,
      buyer_kind: 'corporate',
      currency_code: 'INR',
      rate_bp: 400,
      issued_at: expect.stringMatching(/^2026-12-14T06:00:00/) as unknown,
    };
    expect(InvoiceIssued.read(issued)).toEqual({
      ...shared,
      invoice_ref: original.invoice,
      invoice_number: original.number,
      series: 'B2B',
      gross_minor: '200000',
      tax_minor: '7692',
      net_minor: '192308',
    });
    expect(CreditNoteIssued.read(credited)).toEqual({
      ...shared,
      invoice_ref: note.invoice,
      invoice_number: note.number,
      series: 'CN_B2B',
      reverses_invoice_ref: original.invoice,
      reverses_invoice_number: original.number,
      gross_minor: '-200000',
      tax_minor: '-7692',
      net_minor: '-192308',
    });
    const audits = await sent('AuditRecorded', from);
    expect(
      audits.map(({ payload }) => [
        payload['entity_type'],
        payload['entity_id'],
        payload['action'],
        payload['permission_used'],
        payload['after'],
      ]),
    ).toEqual([
      [
        'invoice',
        original.invoice,
        'issued',
        'order.invoice.issue',
        {
          invoice_number: original.number,
          order_id: input.buyer.order,
          gross_minor: '200000',
          tax_minor: '7692',
          rate_bp: '400',
        },
      ],
      [
        'invoice',
        note.invoice,
        'credited',
        'order.invoice.credit',
        {
          invoice_number: note.number,
          reverses_id: original.invoice,
          gross_minor: '-200000',
          tax_minor: '-7692',
        },
      ],
    ]);
    expect(JSON.stringify([issued, credited, audits])).not.toContain('02ABCDE1234F1Z5');
    expect(PAYMENT.auditActions?.map(({ action }) => action)).toEqual(['issued', 'credited']);
  });

  it('lists a series newest first, page by page, and the rates in force today', async () => {
    const made = [];
    clock = new Date('2031-05-01T06:00:00.000Z');
    for (let n = 0; n < 3; n += 1) made.push(await desk().issueInvoice(clerk, consumer()));
    const list = (below: bigint | null, financialYear = '31-32') =>
      desk().listInvoices(clerk, { series: 'B2C', financialYear, below });
    expect(await list(null)).toEqual(made.toReversed());
    expect((await list(3n)).map(({ serial }) => serial)).toEqual([2n, 1n]);
    expect(await codeOf(list(null, '2031'))).toBe('PAYMENT.BAD_ENTRY');
    const rate = async () =>
      (await desk().gstRates(clerk)).filter(({ hsn }) => hsn === SAMPLE).map((one) => one.rateBp);
    clock = new Date('2027-03-31T18:29:00.000Z');
    expect(await rate()).toEqual([400]);
    clock = new Date('2027-03-31T18:30:00.000Z');
    expect(await rate()).toEqual([700]);
    clock = new Date('2026-03-31T06:00:00.000Z');
    expect(await rate()).toEqual([]);
  });

  it('starts as a module: its contract bound, its outbox swept, its table reachable', async () => {
    const contracts = new ContractRegistry();
    const running = await PAYMENT.start({
      env: env(),
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    try {
      expect(contracts.resolve(PAYMENT_DESK)).toBeDefined();
      expect(running.outboxes).toHaveLength(1);
      await running.health?.[0]?.check();
    } finally {
      await running.stop?.();
    }
  });
});
