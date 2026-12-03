// DM-00 §05 and §07: money is integer paise end to end, with one rounding rule. No floats.
export { MoneyError, type MoneyErrorCode } from './errors.js';
export {
  INR,
  add,
  allocate,
  compare,
  currencyCode,
  equals,
  fromMinor,
  fromRupees,
  fromWire,
  isWholeRupees,
  negate,
  requireWholeRupees,
  subtract,
  sum,
  times,
  toWire,
  zero,
  type CurrencyCode,
  type Money,
  type MoneyWire,
} from './money.js';
export { basisPoints, splitInclusive, type BasisPoints } from './rounding.js';
export { extractGst, gstRateInForce, hsnCode, type GstRateVersion, type GstSplit } from './gst.js';
