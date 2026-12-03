import { MoneyError } from './errors.js';
import type { Money } from './money.js';
import { splitInclusive, type BasisPoints } from './rounding.js';

/**
 * One version of the `gst.hsn` rule set, as DM-04 stores it (`app.hsn_rate`).
 *
 * This package holds no rate. The payment service reads these rows and passes them in, and the
 * invoice pins `hsnRateId` and the rate it used (DM-00 §19).
 */
export interface GstRateVersion {
  readonly hsnRateId: string;
  readonly hsnCode: string;
  readonly rateBp: BasisPoints;
  readonly cessBp: BasisPoints;
  /** First day in force, an India calendar date, `YYYY-MM-DD`. */
  readonly effectiveFrom: string;
  /** First day no longer in force; null while open-ended. */
  readonly effectiveTo: string | null;
}

export interface GstSplit {
  readonly net: Money;
  readonly tax: Money;
  /** What the invoice pins. */
  readonly hsnRateId: string;
  readonly rateBp: BasisPoints;
}

const HSN_CODE = /^([0-9]{4}|[0-9]{6}|[0-9]{8})$/;

/** Strips whitespace, then requires 4, 6 or 8 digits (DM-00 §05). */
export function hsnCode(text: string): string {
  const code = text.replaceAll(/\s/g, '');
  if (!HSN_CODE.test(code)) throw new MoneyError('GST.BAD_HSN_CODE');
  return code;
}

/**
 * The one version in force for a code on a stated India date.
 *
 * The date is always given, never "today" by default: a read that defaults to the present cannot
 * reproduce a past answer (DM-00 §19). No version in force is an error, never a zero rate.
 */
export function gstRateInForce(
  versions: readonly GstRateVersion[],
  code: string,
  onIstDate: string,
): GstRateVersion {
  const wanted = hsnCode(code);
  const day = calendarDate(onIstDate);
  const matches = versions.filter(
    (v) =>
      v.hsnCode === wanted &&
      calendarDate(v.effectiveFrom) <= day &&
      (v.effectiveTo === null || day < calendarDate(v.effectiveTo)),
  );
  const [only, another] = matches;
  if (only === undefined) throw new MoneyError('GST.NO_RATE_IN_FORCE', `${wanted} on ${day}`);
  if (another !== undefined) throw new MoneyError('GST.RATE_AMBIGUOUS', `${wanted} on ${day}`);
  return only;
}

/**
 * Extracts GST from what the buyer was actually charged, after any discount: tax follows the
 * money (DM-00 §07).
 */
export function extractGst(charged: Money, version: GstRateVersion): GstSplit {
  // DM-04's invoice has no cess amount and recomputes tax from the rate alone, so a version
  // carrying a cess cannot be invoiced; refusing is better than dropping it.
  if (version.cessBp !== 0) throw new MoneyError('GST.CESS_NOT_SUPPORTED', version.hsnCode);
  const { net, tax } = splitInclusive(charged, version.rateBp);
  return { net, tax, hsnRateId: version.hsnRateId, rateBp: version.rateBp };
}

function calendarDate(text: string): string {
  const valid =
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(text) &&
    !Number.isNaN(Date.parse(`${text}T00:00:00Z`)) &&
    new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
  if (!valid) throw new MoneyError('GST.BAD_DATE');
  return text;
}
