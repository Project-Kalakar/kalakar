import { describe, expect, it } from '@jest/globals';
import { PaymentError } from '../../src/domain/errors.js';
import { creditSeries, financialYear, indiaDay, invoiceNumber } from '../../src/domain/invoice.js';

const codeOf = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    return error instanceof PaymentError ? error.code : error;
  }
  return undefined;
};

describe('the financial year (DM-04 §06, DM-00 §07)', () => {
  it('runs from 1 April to 31 March, in India', () => {
    // 18:30 UTC is midnight in India.
    expect(indiaDay(new Date('2027-03-31T18:29:59.999Z'))).toBe('2027-03-31');
    expect(indiaDay(new Date('2027-03-31T18:30:00.000Z'))).toBe('2027-04-01');
    expect(financialYear('2027-03-31')).toBe('26-27');
    expect(financialYear('2027-04-01')).toBe('27-28');
    expect(financialYear('2027-01-01')).toBe('26-27');
    expect(financialYear('2026-12-31')).toBe('26-27');
    expect(financialYear('2099-04-01')).toBe('99-00');
    expect(financialYear('2009-04-01')).toBe('09-10');
  });
});

describe('the printed number (Rule 46: sixteen characters at most)', () => {
  it('has its own form for each series', () => {
    expect(invoiceNumber('B2C', '26-27', 1n)).toBe('KLK/B2C/26-27/1');
    expect(invoiceNumber('B2B', '26-27', 12n)).toBe('KLK/B2B/26-27/12');
    expect(invoiceNumber('CN_B2C', '26-27', 123n)).toBe('KLK/CN/26-27/123');
    expect(invoiceNumber('CN_B2B', '26-27', 7n)).toBe('KLK/CNB/26-27/7');
  });

  it('refuses by name the first number that would not fit', () => {
    expect(invoiceNumber('B2C', '26-27', 99n)).toHaveLength(16);
    expect(codeOf(() => invoiceNumber('B2C', '26-27', 100n))).toBe('PAYMENT.SERIES_FULL');
    expect(codeOf(() => invoiceNumber('CN_B2C', '26-27', 1000n))).toBe('PAYMENT.SERIES_FULL');
  });

  it('puts a credit note in its invoice’s kind of series, and credits no credit note', () => {
    expect(creditSeries('B2C')).toBe('CN_B2C');
    expect(creditSeries('B2B')).toBe('CN_B2B');
    expect(codeOf(() => creditSeries('CN_B2C'))).toBe('PAYMENT.IS_CREDIT_NOTE');
    expect(codeOf(() => creditSeries('CN_B2B'))).toBe('PAYMENT.IS_CREDIT_NOTE');
  });
});
