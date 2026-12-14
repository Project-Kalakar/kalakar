import type { InvoiceSeries } from '@kalakar/contracts';
import { PaymentError } from './errors.js';

/** An instant's India calendar day (DM-00 §07), `YYYY-MM-DD`. */
export function indiaDay(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(instant);
}

/** The financial year of an India day, 1 April to 31 March: `26-27`. */
export function financialYear(day: string): string {
  const [year = 0, month = 0] = day.split('-').map(Number);
  const first = month >= 4 ? year : year - 1;
  return [first, first + 1].map((one) => String(one % 100).padStart(2, '0')).join('-');
}

/**
 * DM-04 §06's printed form. Each series has its own, because a number is unique across all four;
 * DM-04 gives the first two and `KLK/CN` for a consumer's credit note, and names none for a
 * company's (decision 0082, request R-0035).
 */
const PRINTED: Readonly<Record<InvoiceSeries, string>> = {
  B2C: 'KLK/B2C',
  B2B: 'KLK/B2B',
  CN_B2C: 'KLK/CN',
  CN_B2B: 'KLK/CNB',
};

/**
 * The number on the document. Rule 46 allows sixteen characters, and DM-04's form leaves the serial
 * two or three of them: past that this refuses by name, and the number goes back to its counter.
 */
export function invoiceNumber(series: InvoiceSeries, year: string, serial: bigint): string {
  const number = `${PRINTED[series]}/${year}/${serial.toString()}`;
  if (number.length > 16) throw new PaymentError('PAYMENT.SERIES_FULL');
  return number;
}

/** The series a credit note for an invoice goes in. */
export function creditSeries(series: InvoiceSeries): InvoiceSeries {
  if (series === 'B2C') return 'CN_B2C';
  if (series === 'B2B') return 'CN_B2B';
  throw new PaymentError('PAYMENT.IS_CREDIT_NOTE');
}
