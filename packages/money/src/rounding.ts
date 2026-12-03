import { MoneyError } from './errors.js';
import { fromMinor, subtract, type Money } from './money.js';

declare const basisPointsBrand: unique symbol;

/** A rate, percentage or multiplier as an integer: 500 is 5%, 22500 is 2.25 times. */
export type BasisPoints = number & { readonly [basisPointsBrand]: true };

export function basisPoints(value: number): BasisPoints {
  if (!Number.isSafeInteger(value) || value < 0) throw new MoneyError('MONEY.BAD_BASIS_POINTS');
  return value as BasisPoints;
}

/**
 * Extracts a tax from a tax-inclusive gross: the only rounding in the platform (DM-00 §07).
 *
 * Half-up on the tax, and net is the remainder, so net + tax is always exactly the gross. The
 * rounding is on the magnitude, so a credit note mirrors its invoice to the paisa, as DM-04's
 * invoice_register_tax_is_computed requires.
 */
export function splitInclusive(gross: Money, rate: BasisPoints): { net: Money; tax: Money } {
  const rateBp = BigInt(basisPoints(rate));
  const denominator = 10_000n + rateBp;
  const sign = gross.minor < 0n ? -1n : 1n;
  const magnitude = gross.minor * sign;
  const taxMinor = (magnitude * rateBp * 2n + denominator) / (denominator * 2n);
  const tax = fromMinor(taxMinor * sign, gross.currency);
  return { net: subtract(gross, tax), tax };
}
