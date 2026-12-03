import { randomInt } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import {
  INR,
  MoneyError,
  add,
  allocate,
  basisPoints,
  compare,
  currencyCode,
  equals,
  extractGst,
  fromMinor,
  fromRupees,
  fromWire,
  gstRateInForce,
  hsnCode,
  isWholeRupees,
  negate,
  requireWholeRupees,
  splitInclusive,
  subtract,
  sum,
  times,
  toWire,
  zero,
  type GstRateVersion,
  type MoneyErrorCode,
} from '../../src/index.js';

const paise = (minor: bigint) => fromMinor(minor, INR);
const USD = currencyCode('USD');

function codeOf(run: () => unknown): MoneyErrorCode | 'no error' {
  try {
    run();
  } catch (error) {
    if (error instanceof MoneyError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('construction', () => {
  it('counts paise', () => {
    expect(fromRupees(2000).minor).toBe(200_000n);
    expect(fromRupees(-5).minor).toBe(-500n);
  });

  it.each([1850.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53])(
    'refuses %p rupees',
    (rupees) => {
      expect(codeOf(() => fromRupees(rupees))).toBe('MONEY.NON_INTEGER_RUPEES');
    },
  );

  it('holds the range of a PostgreSQL bigint and refuses one beyond it', () => {
    expect(paise(2n ** 63n - 1n).minor).toBe(9_223_372_036_854_775_807n);
    expect(paise(-(2n ** 63n)).minor).toBe(-9_223_372_036_854_775_808n);
    expect(codeOf(() => paise(2n ** 63n))).toBe('MONEY.OUT_OF_RANGE');
    expect(codeOf(() => add(paise(2n ** 63n - 1n), paise(1n)))).toBe('MONEY.OUT_OF_RANGE');
    expect(codeOf(() => negate(paise(-(2n ** 63n))))).toBe('MONEY.OUT_OF_RANGE');
  });

  it('refuses a JavaScript number that slipped past the compiler', () => {
    expect(codeOf(() => paise(5 as unknown as bigint))).toBe('MONEY.OUT_OF_RANGE');
  });

  it.each(['inr', 'IN', 'INRR', '', '₹'])('refuses the currency %p', (text) => {
    expect(codeOf(() => currencyCode(text))).toBe('MONEY.BAD_CURRENCY');
  });

  it('cannot be changed after it is made', () => {
    const money = paise(5n) as { minor: bigint };
    expect(() => {
      money.minor = 6n;
    }).toThrow(TypeError);
  });
});

describe('wire form', () => {
  it('carries the amount as a string', () => {
    expect(JSON.stringify(toWire(paise(110_500n)))).toBe('{"minor":"110500","currency":"INR"}');
  });

  it.each([0n, 1n, -1n, 2n ** 53n + 1n, 2n ** 63n - 1n, -(2n ** 63n)])(
    'round-trips %p',
    (minor) => {
      const back = fromWire(JSON.parse(JSON.stringify(toWire(paise(minor)))));
      expect(back.minor).toBe(minor);
    },
  );

  it.each([
    ['a number', { minor: 110500, currency: 'INR' }],
    ['a decimal', { minor: '1105.00', currency: 'INR' }],
    ['a leading zero', { minor: '0110500', currency: 'INR' }],
    ['negative zero', { minor: '-0', currency: 'INR' }],
    ['an exponent', { minor: '1e5', currency: 'INR' }],
    ['a space', { minor: ' 1', currency: 'INR' }],
    ['a newline', { minor: '1\n', currency: 'INR' }],
    ['hexadecimal', { minor: '0x1', currency: 'INR' }],
    ['an empty amount', { minor: '', currency: 'INR' }],
    ['no currency', { minor: '1' }],
    ['a bare string', '110500'],
    ['null', null],
  ])('refuses %s', (_name, wire) => {
    expect(codeOf(() => fromWire(wire))).toBe('MONEY.BAD_WIRE_FORM');
  });
});

describe('arithmetic', () => {
  it('adds, subtracts, multiplies by a count, compares', () => {
    expect(add(paise(5n), paise(7n)).minor).toBe(12n);
    expect(subtract(paise(5n), paise(7n)).minor).toBe(-2n);
    expect(times(paise(5n), 3n).minor).toBe(15n);
    expect(compare(paise(5n), paise(7n))).toBe(-1);
    expect(compare(paise(7n), paise(5n))).toBe(1);
    expect(equals(paise(5n), paise(5n))).toBe(true);
    expect(sum([paise(1n), paise(2n), paise(3n)], INR).minor).toBe(6n);
    expect(sum([], INR)).toEqual(zero(INR));
  });

  it('refuses to mix currencies rather than coercing', () => {
    const dollar = fromMinor(1n, USD);
    for (const run of [
      () => add(paise(1n), dollar),
      () => subtract(paise(1n), dollar),
      () => compare(paise(1n), dollar),
      () => sum([paise(1n), dollar], INR),
    ]) {
      expect(codeOf(run)).toBe('MONEY.CURRENCY_MISMATCH');
    }
  });

  it('knows whole rupees', () => {
    expect(isWholeRupees(paise(185_000n))).toBe(true);
    expect(isWholeRupees(paise(-100n))).toBe(true);
    expect(codeOf(() => requireWholeRupees(paise(185_050n)))).toBe('MONEY.NOT_WHOLE_RUPEES');
  });
});

describe('allocate', () => {
  const minors = (total: bigint, weights: bigint[]) =>
    allocate(paise(total), weights).map((m) => m.minor);

  it("agrees with DM-00's example: Rs 1,000 three ways", () => {
    expect(minors(100_000n, [1n, 1n, 1n])).toEqual([33_334n, 33_333n, 33_333n]);
  });

  it('gives the spare paise to the parts that lost the most, the earlier first when equal', () => {
    expect(minors(100n, [1n, 2n])).toEqual([33n, 67n]);
    expect(minors(2n, [1n, 1n, 1n])).toEqual([1n, 1n, 0n]);
    expect(minors(1n, [1n, 3n])).toEqual([0n, 1n]);
  });

  it('gives a zero weight nothing', () => {
    expect(minors(7n, [0n, 1n, 0n, 1n])).toEqual([0n, 4n, 0n, 3n]);
  });

  it('splits a refund exactly as it split the charge', () => {
    const weights = [1n, 5n, 3n];
    expect(minors(-1001n, weights)).toEqual(minors(1001n, weights).map((m) => -m));
  });

  it('property: the parts always sum to the whole, and each is within one paisa of its share', () => {
    for (let round = 0; round < 5000; round += 1) {
      const total = BigInt(randomInt(0, 2 ** 40)) * (round % 2 === 0 ? 1n : -1n);
      const weights = Array.from({ length: randomInt(1, 12) }, () => BigInt(randomInt(0, 1000)));
      weights.push(BigInt(randomInt(1, 1000)));
      const weightSum = weights.reduce((a, b) => a + b, 0n);
      const parts = minors(total, weights);
      expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
      parts.forEach((part, i) => {
        const gap = part * weightSum - total * (weights[i] ?? 0n);
        expect(gap < weightSum && gap > -weightSum).toBe(true);
      });
    }
  });

  it.each([[[]], [[0n, 0n]], [[1n, -1n, 5n]]])('refuses the weights %p', (weights) => {
    expect(codeOf(() => allocate(paise(1n), weights))).toBe('MONEY.BAD_WEIGHTS');
  });
});

describe('splitInclusive', () => {
  it("agrees with DM-00's worked example: Rs 2,000 at 500 bp (the model's own figures)", () => {
    const { net, tax } = splitInclusive(fromRupees(2000), basisPoints(500));
    expect([net.minor, tax.minor]).toEqual([190_476n, 9_524n]);
  });

  it('rounds an exact half up, and net absorbs it', () => {
    // Synthetic: at 10000 bp the tax is exactly half the gross.
    const { net, tax } = splitInclusive(paise(3n), basisPoints(10_000));
    expect([net.minor, tax.minor]).toEqual([1n, 2n]);
  });

  it('is zero tax at a zero rate', () => {
    const { net, tax } = splitInclusive(paise(999n), basisPoints(0));
    expect([net.minor, tax.minor]).toEqual([999n, 0n]);
  });

  it("property: sums exactly, mirrors on a credit note, and matches DM-04's recomputation", () => {
    for (let round = 0; round < 5000; round += 1) {
      const gross = BigInt(randomInt(1, 2 ** 40));
      const rate = randomInt(0, 10_001); // synthetic rates over DM-04's whole permitted range
      const { net, tax } = splitInclusive(paise(gross), basisPoints(rate));
      expect(net.minor + tax.minor).toBe(gross);
      // invoice_register_tax_is_computed, as PostgreSQL evaluates it in integers.
      const d = 10_000n + BigInt(rate);
      expect(tax.minor).toBe((gross * BigInt(rate) + d / 2n) / d);
      const credit = splitInclusive(paise(-gross), basisPoints(rate));
      expect([credit.net.minor, credit.tax.minor]).toEqual([-net.minor, -tax.minor]);
    }
  });

  it.each([-1, 0.5, Number.NaN])('refuses %p basis points', (value) => {
    expect(codeOf(() => basisPoints(value))).toBe('MONEY.BAD_BASIS_POINTS');
  });
});

describe('GST', () => {
  // SYNTHETIC rates and dates (plan §B14). Not real GST rates.
  const version = (over: Partial<GstRateVersion>): GstRateVersion => ({
    hsnRateId: 'synthetic-a',
    hsnCode: '9999',
    rateBp: basisPoints(777),
    cessBp: basisPoints(0),
    effectiveFrom: '2026-04-01',
    effectiveTo: '2026-10-01',
    ...over,
  });
  const versions = [
    version({}),
    version({
      hsnRateId: 'synthetic-b',
      rateBp: basisPoints(888),
      effectiveFrom: '2026-10-01',
      effectiveTo: null,
    }),
    version({ hsnRateId: 'synthetic-other', hsnCode: '8888' }),
  ];

  it.each([
    ['2026-04-01', 'synthetic-a'],
    ['2026-09-30', 'synthetic-a'],
    ['2026-10-01', 'synthetic-b'],
    ['2031-01-01', 'synthetic-b'],
  ])('on %s reads %s', (day, id) => {
    expect(gstRateInForce(versions, '9999', day).hsnRateId).toBe(id);
  });

  it('refuses rather than assuming a rate', () => {
    expect(codeOf(() => gstRateInForce(versions, '9999', '2026-03-31'))).toBe(
      'GST.NO_RATE_IN_FORCE',
    );
    expect(codeOf(() => gstRateInForce(versions, '7777', '2026-05-01'))).toBe(
      'GST.NO_RATE_IN_FORCE',
    );
    expect(codeOf(() => gstRateInForce([], '9999', '2026-05-01'))).toBe('GST.NO_RATE_IN_FORCE');
  });

  it('refuses two versions in force on one day', () => {
    const overlapping = [...versions, version({ hsnRateId: 'synthetic-c' })];
    expect(codeOf(() => gstRateInForce(overlapping, '9999', '2026-05-01'))).toBe(
      'GST.RATE_AMBIGUOUS',
    );
  });

  it.each(['2026-02-30', '2026-13-01', '1 May 2026', '2026-05-01T00:00:00Z', ''])(
    'refuses the date %p',
    (day) => {
      expect(codeOf(() => gstRateInForce(versions, '9999', day))).toBe('GST.BAD_DATE');
    },
  );

  it('normalises an HSN code and refuses a malformed one', () => {
    expect(hsnCode(' 99 99 ')).toBe('9999');
    for (const text of ['999', '99999', '9999999', '999999999', 'ABCD', '']) {
      expect(codeOf(() => hsnCode(text))).toBe('GST.BAD_HSN_CODE');
    }
  });

  it('extracts from what was charged and returns what the invoice pins', () => {
    const [first] = versions;
    if (first === undefined) throw new Error('fixture');
    const split = extractGst(fromRupees(1000), first);
    // 100000 x 777 / 10777 = 7209.8..., so 7210.
    expect(split).toEqual({
      net: paise(92_790n),
      tax: paise(7_210n),
      hsnRateId: 'synthetic-a',
      rateBp: 777,
    });
  });

  it('refuses a version that carries a cess, which a DM-04 invoice cannot hold', () => {
    expect(codeOf(() => extractGst(fromRupees(1), version({ cessBp: basisPoints(100) })))).toBe(
      'GST.CESS_NOT_SUPPORTED',
    );
  });
});
