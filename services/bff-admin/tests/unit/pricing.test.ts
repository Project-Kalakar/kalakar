import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  PRICING_DESK,
  type BffRequest,
  type PricingContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// The pricing engine in the console (decision 0087): each route asks ENG-03 exactly what was sent,
// money as decimal text. Every person, craft and payout is invented; the bands are DM-18's seed.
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
const craft = mint('craft').displayId;
const since = new Date('2026-08-01T00:00:00+05:30');
const written = new Date('2026-12-16T06:00:00Z');
const draft = mint('rule').id;
const approvalId = mint('rule').id;
const ruleVersionId = '019fb970-b840-7000-8000-000000000001';

const calls: { method: string; args: unknown[] }[] = [];
const answers: Partial<Record<keyof PricingContract, (...args: unknown[]) => unknown>> = {
  bands: () => ({
    inForce: {
      ruleVersionId,
      versionNo: 1,
      since,
      bands: [{ class: 'jewellery', basis: 'artisan_payout', minBp: 20000, maxBp: 24000 }],
      floorMinor: 80000n,
      craftBand: {},
    },
    drafts: [
      {
        draft,
        versionNo: 2,
        craftBand: { [craft]: 'jewellery' },
        writtenBy: person.displayId,
        writtenAt: written,
      },
    ],
  }),
  versions: () => ({
    items: [
      {
        ruleVersionId: draft,
        versionNo: 2,
        status: 'draft',
        since: null,
        until: null,
        writtenAt: written,
        writtenBy: person.displayId,
        bands: [],
        floorMinor: 900719925474099400n,
        craftBand: { [craft]: 'jewellery' },
        subjectRef: 'pricing.bands@2:' + 'a'.repeat(64),
        currentBase: true,
      },
    ],
    next: 2,
    sampleReadOnly: true,
  }),
  quote: () => ({
    ruleVersionId,
    versionNo: 1,
    class: 'jewellery',
    minMinor: 9_007_199_254_740_993n,
    maxMinor: 240000n,
    floorMinor: 80000n,
    belowFloor: false,
  }),
  writeBands: () => ({ requestId: approvalId, expiresAt: written }),
  activateBands: () => undefined,
};
const contracts = new ContractRegistry();
contracts.bind(
  PRICING_DESK,
  new Proxy(
    {},
    {
      get:
        (_target, method: string) =>
        (_caller: unknown, ...args: unknown[]) => {
          calls.push({ method, args });
          const answer = answers[method as keyof PricingContract];
          return answer === undefined
            ? Promise.reject(new Error(`${method} was not expected`))
            : Promise.resolve(answer(...args));
        },
    },
  ) as PricingContract,
);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

describe('the pricing engine in the console (decision 0087)', () => {
  it('tells the bands and the drafts in the wire form', async () => {
    expect(await ask('/pricing/bands', null)).toEqual({
      status: 200,
      body: {
        inForce: {
          ruleVersionId,
          versionNo: 1,
          since: since.toISOString(),
          bands: [{ class: 'jewellery', basis: 'artisan_payout', minBp: 20000, maxBp: 24000 }],
          floorMinor: '80000',
          craftBand: {},
        },
        drafts: [
          {
            draft,
            versionNo: 2,
            craftBand: { [craft]: 'jewellery' },
            writtenBy: person.displayId,
            writtenAt: written.toISOString(),
          },
        ],
      },
    });
  });

  it('preserves exact version boundaries and signed subjects on a page', async () => {
    const form = { before: 3 };
    const result = await ask('/pricing/versions', form);
    expect(result).toEqual({
      status: 200,
      body: {
        items: [
          {
            ruleVersionId: draft,
            versionNo: 2,
            status: 'draft',
            since: null,
            until: null,
            writtenAt: written.toISOString(),
            writtenBy: person.displayId,
            bands: [],
            floorMinor: '900719925474099400',
            craftBand: { [craft]: 'jewellery' },
            subjectRef: 'pricing.bands@2:' + 'a'.repeat(64),
            currentBase: true,
          },
        ],
        next: 2,
        sampleReadOnly: true,
      },
    });
    expect(calls).toEqual([{ method: 'versions', args: [form] }]);
  });

  it('rejects ambiguous filters, a missing base version, altered figures and a short reason', async () => {
    for (const query of [
      { before: 2, version: 1 },
      { before: 0 },
      { version: 2147483648 },
      { version: 1.5 },
      { writer: person.id },
    ]) {
      expect((await ask('/pricing/versions', query)).status).toBe(400);
    }
    const body = { draft, craftBand: {}, justification: 'Synthetic review' };
    for (const invalid of [
      body,
      { ...body, basedOn: ruleVersionId, floorMinor: '100' },
      { ...body, basedOn: ruleVersionId, justification: 'x' },
    ]) {
      expect((await ask('/pricing/bands/write', invalid)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  it('asks for a range exactly as sent', async () => {
    expect(await ask('/pricing/quote', { craft, payoutMinor: '100000' })).toEqual({
      status: 200,
      body: {
        ruleVersionId,
        versionNo: 1,
        class: 'jewellery',
        minMinor: '9007199254740993',
        maxMinor: '240000',
        floorMinor: '80000',
        belowFloor: false,
      },
    });
    expect(calls).toEqual([{ method: 'quote', args: [{ craft, payoutMinor: 100000n }] }]);
  });

  it('writes and puts in force exactly as sent', async () => {
    const writing = {
      draft,
      basedOn: ruleVersionId,
      craftBand: { [craft]: 'jewellery' },
      justification: ' Our map for review ',
    };
    expect(await ask('/pricing/bands/write', writing)).toEqual({
      status: 200,
      body: { requestId: approvalId, expiresAt: written.toISOString() },
    });
    expect(calls).toEqual([
      { method: 'writeBands', args: [{ ...writing, justification: 'Our map for review' }] },
    ]);
    expect(await ask('/pricing/bands/activate', { draft, approvalId })).toEqual({ status: 204 });
    expect(calls).toEqual([{ method: 'activateBands', args: [{ draft, approvalId }] }]);
  });

  it('refuses what the engine would refuse before asking it', async () => {
    for (const [path, body] of [
      ['/pricing/quote', { craft: 'piece_x', payoutMinor: '1' }],
      ['/pricing/quote', { craft, payoutMinor: '0' }],
      ['/pricing/quote', { craft, payoutMinor: '1.5' }],
      [
        '/pricing/bands/write',
        {
          draft,
          basedOn: ruleVersionId,
          craftBand: { piece_x: 'jewellery' },
          justification: 'Synthetic entry',
        },
      ],
      [
        '/pricing/bands/write',
        { draft: 'x', basedOn: ruleVersionId, craftBand: {}, justification: 'Synthetic entry' },
      ],
      ['/pricing/bands/activate', { draft, approvalId: 'x' }],
    ] as const) {
      expect((await ask(path, body)).status).toBe(400);
      expect(calls).toEqual([]);
    }
  });

  it("puts each of the engine's refusals in words", () => {
    for (const [code, status] of [
      ['PRICING.NO_RULE', 503],
      ['PRICING.NO_BAND', 409],
      ['PRICING.OTHER_BASIS', 409],
      ['PRICING.BAD_ENTRY', 422],
      ['PRICING.BAD_MAP', 422],
      ['PRICING.WRITTEN_MEANWHILE', 409],
      ['PRICING.UNKNOWN_DRAFT', 404],
      ['PRICING.APPROVAL_REQUIRED', 403],
      ['PRICING.TEST_ACCOUNT', 403],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
