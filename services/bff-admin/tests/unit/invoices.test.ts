import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  PAYMENT_DESK,
  type BffRequest,
  type InvoiceView,
  type PaymentContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// The invoice register in the console (decision 0082): each route asks SVC-10 exactly what was sent
// and answers in the wire form. Every order, piece, code, rate and amount is invented.
const person = mint('user');
const signedIn = (path: string, body: unknown): BffRequest => ({
  method: 'POST',
  path,
  query: {},
  body,
  correlationId: 'synthetic-correlation',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4318',
    origin: 'http://localhost:4318',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});
const invoiceId = mint('pay').id;
const creditId = mint('pay').id;
const order = mint('order').displayId;
const piece = mint('piece').displayId;
const issuedAt = new Date('2026-12-15T05:00:00Z');
const invoice: InvoiceView = {
  invoice: invoiceId,
  number: 'KLK/B2C/26-27/7',
  series: 'B2C',
  financialYear: '26-27',
  serial: 9_007_199_254_740_993n,
  buyer: { kind: 'consumer', order },
  placeOfSupply: '02',
  grossMinor: 105_000n,
  taxMinor: 5_000n,
  netMinor: 100_000n,
  rateBp: 500,
  lines: [
    {
      piece,
      description: 'Sample piece',
      hsn: '9999',
      quantity: 1,
      grossMinor: 105_000n,
      taxMinor: 5_000n,
      netMinor: 100_000n,
    },
  ],
  reverses: null,
  creditedBy: null,
  issuedAt,
};
const invoiceWire = {
  ...invoice,
  serial: '9007199254740993',
  grossMinor: '105000',
  taxMinor: '5000',
  netMinor: '100000',
  lines: [{ ...invoice.lines[0], grossMinor: '105000', taxMinor: '5000', netMinor: '100000' }],
  issuedAt: issuedAt.toISOString(),
};

const calls: { method: string; args: unknown[] }[] = [];
const stub = new Proxy(
  {},
  {
    get:
      (_target, method: string) =>
      (_caller: unknown, ...args: unknown[]) => {
        calls.push({ method, args });
        if (method === 'listInvoices') return Promise.resolve([invoice]);
        if (method === 'gstRates') {
          return Promise.resolve([
            { hsn: '9999', description: 'Sample', rateBp: 500, confirmedByCa: false },
          ]);
        }
        return Promise.resolve(invoice);
      },
  },
);
const contracts = new ContractRegistry();
contracts.bind(PAYMENT_DESK, stub as PaymentContract);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};
const line = {
  piece,
  description: ' Sample piece ',
  hsn: '9999',
  quantity: 1,
  grossMinor: '105000',
};
const issue = {
  invoice: invoiceId,
  buyer: { kind: 'consumer', order },
  placeOfSupply: '02',
  lines: [line],
};

describe('the invoice register in the console (decision 0082)', () => {
  it('tells a series, an invoice and the rates in the wire form', async () => {
    expect(
      await ask('/invoices/list', { series: 'B2C', financialYear: '26-27', below: '12' }),
    ).toEqual({
      status: 200,
      body: [invoiceWire],
    });
    expect(calls).toEqual([
      { method: 'listInvoices', args: [{ series: 'B2C', financialYear: '26-27', below: 12n }] },
    ]);
    expect(
      await ask('/invoices/list', { series: 'CN_B2B', financialYear: '26-27', below: null }),
    ).toMatchObject({
      status: 200,
    });
    expect(calls).toEqual([
      { method: 'listInvoices', args: [{ series: 'CN_B2B', financialYear: '26-27', below: null }] },
    ]);
    expect(await ask('/invoices/view', { invoice: invoiceId })).toEqual({
      status: 200,
      body: invoiceWire,
    });
    expect(calls).toEqual([{ method: 'viewInvoice', args: [invoiceId] }]);
    expect(await ask('/invoices/rates', null)).toEqual({
      status: 200,
      body: [{ hsn: '9999', description: 'Sample', rateBp: 500, confirmedByCa: false }],
    });
  });

  it('sends an invoice and a credit note exactly as asked, amounts as whole paise', async () => {
    expect(await ask('/invoices/issue', issue)).toEqual({ status: 200, body: invoiceWire });
    expect(calls).toEqual([
      {
        method: 'issueInvoice',
        args: [
          { ...issue, lines: [{ ...line, description: 'Sample piece', grossMinor: 105_000n }] },
        ],
      },
    ]);
    const company = {
      ...issue,
      buyer: {
        kind: 'corporate',
        order: mint('corpord').displayId,
        gstin: '02ABCDE1234F1Z5',
        poReference: ' PO-SAMPLE-1 ',
      },
    };
    expect(await ask('/invoices/issue', company)).toMatchObject({ status: 200 });
    expect(calls[0]?.args).toMatchObject([{ buyer: { poReference: 'PO-SAMPLE-1' } }]);
    expect(await ask('/invoices/credit', { creditNote: creditId, invoice: invoiceId })).toEqual({
      status: 200,
      body: invoiceWire,
    });
    expect(calls).toEqual([
      { method: 'creditInvoice', args: [{ creditNote: creditId, invoice: invoiceId }] },
    ]);
  });

  it('refuses what SVC-10 would refuse before asking it', async () => {
    for (const [path, body] of [
      ['/invoices/list', { series: 'B2X', financialYear: '26-27', below: null }],
      ['/invoices/list', { series: 'B2C', financialYear: '2026', below: null }],
      ['/invoices/list', { series: 'B2C', financialYear: '26-27', below: '0' }],
      ['/invoices/view', { invoice: 'x' }],
      ['/invoices/issue', { ...issue, invoice: 'x' }],
      ['/invoices/issue', { ...issue, placeOfSupply: '2' }],
      ['/invoices/issue', { ...issue, lines: [] }],
      [
        '/invoices/issue',
        { ...issue, buyer: { kind: 'consumer', order: mint('corpord').displayId } },
      ],
      [
        '/invoices/issue',
        {
          ...issue,
          buyer: {
            kind: 'corporate',
            order: mint('corpord').displayId,
            gstin: 'X',
            poReference: 'P',
          },
        },
      ],
      ['/invoices/issue', { ...issue, lines: [{ ...line, hsn: '12345' }] }],
      ['/invoices/issue', { ...issue, lines: [{ ...line, grossMinor: '0' }] }],
      ['/invoices/issue', { ...issue, lines: [{ ...line, grossMinor: '1.5' }] }],
      ['/invoices/issue', { ...issue, lines: [{ ...line, quantity: 0 }] }],
      ['/invoices/issue', { ...issue, lines: [{ ...line, description: '  ' }] }],
      ['/invoices/credit', { creditNote: 'x', invoice: invoiceId }],
    ] as const) {
      expect(await ask(path, body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it("puts SVC-10's refusals into words", () => {
    for (const [code, status] of [
      ['PAYMENT.UNKNOWN_INVOICE', 404],
      ['PAYMENT.BAD_ENTRY', 422],
      ['PAYMENT.BAD_GSTIN', 422],
      ['PAYMENT.BAD_HSN', 422],
      ['PAYMENT.NO_RATE_IN_FORCE', 409],
      ['PAYMENT.RATE_NOT_CONFIRMED', 409],
      ['PAYMENT.MIXED_RATES', 409],
      ['PAYMENT.CESS_NOT_SUPPORTED', 409],
      ['PAYMENT.PIECE_TWICE', 422],
      ['PAYMENT.ALREADY_INVOICED', 409],
      ['PAYMENT.ALREADY_CREDITED', 409],
      ['PAYMENT.IS_CREDIT_NOTE', 409],
      ['PAYMENT.CONFLICT', 409],
      ['PAYMENT.SERIES_FULL', 409],
      ['PAYMENT.NO_COUNTER', 503],
      ['PAYMENT.TEST_ACCOUNT', 403],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
