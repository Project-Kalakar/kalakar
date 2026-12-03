import { MoneyError } from './errors.js';

declare const moneyBrand: unique symbol;
declare const currencyBrand: unique symbol;

/** ISO 4217 form, three upper-case letters. */
export type CurrencyCode = string & { readonly [currencyBrand]: true };

/**
 * An integer count of minor units and its currency (DM-00 §05). The brand makes a bare
 * `{ minor, currency }` unconstructible outside this module.
 */
export interface Money {
  readonly minor: bigint;
  readonly currency: CurrencyCode;
  readonly [moneyBrand]: true;
}

/** Money on the wire: the amount is always a string, because JSON numbers are doubles. */
export interface MoneyWire {
  readonly minor: string;
  readonly currency: string;
}

// The range of a PostgreSQL bigint, which is where every amount is stored.
const MIN_MINOR = -(2n ** 63n);
const MAX_MINOR = 2n ** 63n - 1n;

const WIRE_MINOR = /^(0|-?[1-9][0-9]{0,18})$/;

export function currencyCode(text: string): CurrencyCode {
  if (!/^[A-Z]{3}$/.test(text)) throw new MoneyError('MONEY.BAD_CURRENCY');
  return text as CurrencyCode;
}

export const INR: CurrencyCode = currencyCode('INR');

export function fromMinor(minor: bigint, currency: CurrencyCode): Money {
  // A number slipped past the compiler (untyped JSON, for example) is refused, not converted.
  if (typeof minor !== 'bigint') throw new MoneyError('MONEY.OUT_OF_RANGE', 'not a bigint');
  if (minor < MIN_MINOR || minor > MAX_MINOR) throw new MoneyError('MONEY.OUT_OF_RANGE');
  return Object.freeze({ minor, currency: currencyCode(currency) }) as Money;
}

export function fromRupees(rupees: number): Money {
  // Beyond 2^53 a number no longer holds every integer, so it may already be wrong.
  if (!Number.isSafeInteger(rupees)) throw new MoneyError('MONEY.NON_INTEGER_RUPEES');
  return fromMinor(BigInt(rupees) * 100n, INR);
}

export function zero(currency: CurrencyCode): Money {
  return fromMinor(0n, currency);
}

export function toWire(money: Money): MoneyWire {
  return { minor: money.minor.toString(), currency: money.currency };
}

/** Reads the wire form. A number, a float, a leading zero or an unknown shape is refused. */
export function fromWire(wire: unknown): Money {
  if (typeof wire !== 'object' || wire === null || !('minor' in wire) || !('currency' in wire)) {
    throw new MoneyError('MONEY.BAD_WIRE_FORM');
  }
  const { minor, currency } = wire;
  if (typeof minor !== 'string' || typeof currency !== 'string' || !WIRE_MINOR.test(minor)) {
    throw new MoneyError('MONEY.BAD_WIRE_FORM');
  }
  return fromMinor(BigInt(minor), currencyCode(currency));
}

export function add(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return fromMinor(a.minor + b.minor, a.currency);
}

export function subtract(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return fromMinor(a.minor - b.minor, a.currency);
}

export function negate(a: Money): Money {
  return fromMinor(-a.minor, a.currency);
}

/** The sum; the currency is stated, so an empty list is zero of that currency. */
export function sum(amounts: readonly Money[], currency: CurrencyCode): Money {
  return amounts.reduce(add, zero(currency));
}

/** A whole count of the same amount (a line's quantity). */
export function times(a: Money, count: bigint): Money {
  return fromMinor(a.minor * count, a.currency);
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  sameCurrency(a, b);
  if (a.minor === b.minor) return 0;
  return a.minor < b.minor ? -1 : 1;
}

export function equals(a: Money, b: Money): boolean {
  return compare(a, b) === 0;
}

/** Agreed payouts, shop prices and fixed coupon amounts are whole rupees (DM-00 §05). */
export function isWholeRupees(a: Money): boolean {
  return a.minor % 100n === 0n;
}

export function requireWholeRupees(a: Money): Money {
  if (!isWholeRupees(a)) throw new MoneyError('MONEY.NOT_WHOLE_RUPEES');
  return a;
}

/**
 * Splits an amount in proportion to the weights. The parts always sum to the whole (DM-00 §07).
 *
 * Each part is rounded down, and the paise left over go one each to the parts that lost the
 * most by that, the earlier part first when equal: Rs 1,000 three ways is 33334 + 33333 + 33333.
 * A negative total (a refund, a credit note) splits exactly as its positive does.
 */
export function allocate(total: Money, weights: readonly bigint[]): Money[] {
  const weightSum = weights.reduce((a, b) => a + b, 0n);
  if (weightSum <= 0n || weights.some((w) => w < 0n)) throw new MoneyError('MONEY.BAD_WEIGHTS');

  const sign = total.minor < 0n ? -1n : 1n;
  const whole = total.minor * sign;
  const parts = weights.map((weight, index) => ({
    index,
    minor: (whole * weight) / weightSum,
    lost: (whole * weight) % weightSum,
  }));

  let left = whole - parts.reduce((a, p) => a + p.minor, 0n);
  const byLoss = [...parts].sort((a, b) =>
    a.lost === b.lost ? a.index - b.index : a.lost > b.lost ? -1 : 1,
  );
  for (const part of byLoss) {
    if (left === 0n) break;
    part.minor += 1n;
    left -= 1n;
  }
  return parts.map((p) => fromMinor(p.minor * sign, total.currency));
}

function sameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new MoneyError('MONEY.CURRENCY_MISMATCH');
}
