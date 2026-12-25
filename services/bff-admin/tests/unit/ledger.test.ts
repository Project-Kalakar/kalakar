import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  LEDGER_DESK,
  PAYOUT_ENGINE,
  PIECE_DESK,
  type BffRequest,
  type LedgerContract,
  type PayoutEngineContract,
  type PayoutSagaView,
  type PayoutView,
  type PieceContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// Paying makers in the console (decision 0083): each route asks SVC-13 exactly what was sent and
// answers in the wire form, money as decimal text. Every person, piece and amount is invented.
const person = mint('user');
const other = mint('user');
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
const payoutRef = mint('po').displayId;
const delivered = new Date('2026-12-01T10:00:00Z');
const paidAt = new Date('2026-12-08T06:00:00Z');
const payout: PayoutView = {
  payout: payoutRef,
  artisan: mint('artisan').displayId,
  piece: mint('piece').displayId,
  order: mint('order').displayId,
  amountMinor: 9_007_199_254_740_993n,
  state: 'paid',
  reasonCode: null,
  dueOn: '2026-12-08',
  deliveredAt: delivered,
  approvedBy: other.displayId,
  releasedBy: person.displayId,
  paidAt,
  bankReference: 'UTR-SAMPLE-1',
  attempts: 1,
};
const payoutWire = {
  ...payout,
  amountMinor: '9007199254740993',
  deliveredAt: delivered.toISOString(),
  paidAt: paidAt.toISOString(),
};
const movement = mint('artisan').id;
const reserve = {
  balanceMinor: 5000n,
  dueMinor: 10_000n,
  coverageBp: 5000,
  movements: [
    {
      movement,
      direction: 'fund' as const,
      amountMinor: 5000n,
      reason: 'correction' as const,
      payout: null,
      balanceAfterMinor: 5000n,
      at: paidAt,
    },
  ],
};
const reserveWire = {
  balanceMinor: '5000',
  dueMinor: '10000',
  coverageBp: 5000,
  movements: [
    {
      movement,
      direction: 'fund',
      amountMinor: '5000',
      reason: 'correction',
      payout: null,
      balanceAfterMinor: '5000',
      at: paidAt.toISOString(),
    },
  ],
};

const calls: { method: string; args: unknown[] }[] = [];
const answers: Partial<Record<keyof LedgerContract, (...args: unknown[]) => unknown>> = {
  makerBalances: () => [
    {
      artisan: payout.artisan,
      owedMinor: payout.amountMinor,
      advancesMinor: 0n,
      paidMinor: 505n,
      monthPaidMinor: 202n,
      monthCount: 2,
    },
  ],
  openPayouts: () => [payout],
  approvePayout: () => payout,
  startPayout: () => payout,
  recordPaid: () => payout,
  recordFailed: () => payout,
  reserve: () => reserve,
  moveReserve: () => reserve,
  trialBalances: () => [
    {
      businessDate: '2026-12-08',
      debitMinor: 7n,
      creditMinor: 7n,
      postings: 3n,
      chainVerified: true,
      coverageBp: null,
      balanced: true,
      ranAt: paidAt,
    },
  ],
  accounts: () => [
    { code: '1010', name: 'Payout reserve', type: 'asset', debitMinor: 9n, creditMinor: 2n },
  ],
};
const stub = (table: Partial<Record<string, (...args: unknown[]) => unknown>>): object =>
  new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (_caller: unknown, ...args: unknown[]) => {
          calls.push({ method, args });
          const answer = table[method];
          return answer === undefined
            ? Promise.reject(new Error(`${method} was not expected`))
            : Promise.resolve(answer(...args));
        },
    },
  );
const dueAt = new Date('2026-12-08T05:30:00Z');
const dueSoon: PayoutSagaView = {
  saga: mint('saga').displayId,
  order: mint('order').displayId,
  piece: mint('piece').displayId,
  status: 'compensating',
  step: 'retry_transfer',
  dueAt,
  overdue: true,
  reason: 'PAYOUT.TRANSFER_FAILED',
  openExceptions: 2,
};
const contracts = new ContractRegistry();
contracts.bind(LEDGER_DESK, stub(answers) as LedgerContract);
contracts.bind(PAYOUT_ENGINE, stub({ dueSoon: () => [dueSoon] }) as PayoutEngineContract);
contracts.bind(
  PIECE_DESK,
  stub({ agreePayout: () => Promise.reject(new Error('x')) }) as PieceContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

describe('paying makers in the console (decision 0083)', () => {
  it('tells the payouts, the reserve and the books in the wire form', async () => {
    expect(await ask('/payouts/open', null)).toEqual({ status: 200, body: [payoutWire] });
    expect(await ask('/payouts/reserve', null)).toEqual({ status: 200, body: reserveWire });
    expect(await ask('/ledger/trial-balances', null)).toEqual({
      status: 200,
      body: [
        {
          businessDate: '2026-12-08',
          debitMinor: '7',
          creditMinor: '7',
          postings: '3',
          chainVerified: true,
          coverageBp: null,
          balanced: true,
          ranAt: paidAt.toISOString(),
        },
      ],
    });
    expect(await ask('/payouts/due-soon', null)).toEqual({
      status: 200,
      body: [{ ...dueSoon, dueAt: dueAt.toISOString() }],
    });
    expect(calls).toEqual([{ method: 'dueSoon', args: [] }]);
    expect(await ask('/ledger/accounts', null)).toEqual({
      status: 200,
      body: [
        { code: '1010', name: 'Payout reserve', type: 'asset', debitMinor: '9', creditMinor: '2' },
      ],
    });
  });

  it('reads the maker balances without accepting a caller partition or rounding paise', async () => {
    expect((await ask('/payouts/balances', { synthetic: true })).status).toBe(400);
    expect(calls).toEqual([]);
    expect(await ask('/payouts/balances', null)).toEqual({
      status: 200,
      body: [
        {
          artisan: payout.artisan,
          owedMinor: '9007199254740993',
          advancesMinor: '0',
          paidMinor: '505',
          monthPaidMinor: '202',
          monthCount: 2,
        },
      ],
    });
    expect(calls).toEqual([{ method: 'makerBalances', args: [] }]);
  });

  it('sends each step exactly as asked', async () => {
    const attempt = mint('artisan').id;
    for (const [path, body, method, args] of [
      ['/payouts/approve', { payout: payoutRef }, 'approvePayout', [payoutRef]],
      [
        '/payouts/start',
        { payout: payoutRef, attempt },
        'startPayout',
        [{ payout: payoutRef, attempt }],
      ],
      [
        '/payouts/paid',
        { payout: payoutRef, attemptNo: 2, bankReference: ' UTR-SAMPLE-1 ' },
        'recordPaid',
        [{ payout: payoutRef, attemptNo: 2, bankReference: 'UTR-SAMPLE-1' }],
      ],
      [
        '/payouts/failed',
        { payout: payoutRef, attemptNo: 2, failure: 'rail_declined' },
        'recordFailed',
        [{ payout: payoutRef, attemptNo: 2, failure: 'rail_declined' }],
      ],
    ] as const) {
      expect(await ask(path, body)).toEqual({ status: 200, body: payoutWire });
      expect(calls).toEqual([{ method, args }]);
    }
    const moving = {
      movement,
      direction: 'fund',
      amountMinor: '500000000001',
      reason: 'correction',
    };
    expect(await ask('/payouts/reserve/move', moving)).toEqual({ status: 200, body: reserveWire });
    expect(calls).toEqual([
      { method: 'moveReserve', args: [{ ...moving, amountMinor: 500_000_000_001n }] },
    ]);
  });

  it('refuses what the ledger would refuse before asking it', async () => {
    for (const [path, body] of [
      ['/payouts/approve', { payout: 'po_x' }],
      ['/payouts/paid', { payout: payoutRef, bankReference: 'UTR-1' }],
      ['/payouts/failed', { payout: payoutRef, failure: 'rail_declined' }],
      ['/payouts/paid', { payout: payoutRef, bankReference: 'UTR-1', attemptNo: 0 }],
      ['/payouts/failed', { payout: payoutRef, failure: 'rail_declined', attemptNo: -1 }],
      ['/payouts/start', { payout: payoutRef, attempt: 'x' }],
      ['/payouts/paid', { payout: payoutRef, attemptNo: 2, bankReference: 'UT' }],
      ['/payouts/failed', { payout: payoutRef, attemptNo: 2, failure: 'lost' }],
      [
        '/payouts/reserve/move',
        { movement, direction: 'fund', amountMinor: '0', reason: 'correction' },
      ],
      [
        '/payouts/reserve/move',
        { movement, direction: 'fund', amountMinor: '1.5', reason: 'correction' },
      ],
      [
        '/payouts/reserve/move',
        { movement, direction: 'fund', amountMinor: '1', reason: 'payout_release' },
      ],
      ['/pieces/agree-payout', { piece: 'piece_x' }],
    ] as const) {
      expect(await ask(path, body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it('puts the ledger’s refusals into words', () => {
    for (const [code, status] of [
      ['LEDGER.UNKNOWN_PAYOUT', 404],
      ['LEDGER.UNKNOWN_ARTISAN', 404],
      ['LEDGER.WRONG_STATE', 409],
      ['LEDGER.SAME_PERSON', 403],
      ['LEDGER.NOT_DUE', 409],
      ['LEDGER.RESERVE_SHORT', 409],
      ['LEDGER.BAD_REFERENCE', 422],
      ['LEDGER.BAD_ENTRY', 422],
      ['LEDGER.CONFLICT', 409],
      ['LEDGER.TEST_ACCOUNT', 403],
      ['LEDGER.BOOKS_ENVIRONMENT', 403],
      ['PIECE.NO_RATE', 409],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
