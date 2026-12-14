import { describe, expect, it } from '@jest/globals';
import { CHART, normalSide, typeOf } from '../../src/domain/chart.js';
import { addDays, indiaDay } from '../../src/domain/days.js';
import {
  delivered,
  invoiceIssued,
  released,
  reserveMoved,
  reversed,
  totals,
  type Entry,
} from '../../src/domain/entries.js';

const balanced = (entries: readonly Entry[]) => {
  const { debit, credit } = totals(entries);
  return debit === credit;
};
const lines = (entries: readonly Entry[]) =>
  entries.map(({ account, side, amountMinor, artisan }) =>
    [account, side, amountMinor, artisan ?? null].join(' '),
  );

describe('the chart (task 2.26, blueprint §15)', () => {
  it('has each code once, and each type grows on its own side', () => {
    expect(new Set(CHART.map(([code]) => code)).size).toBe(CHART.length);
    expect(CHART.map(([code]) => code)).toEqual(CHART.map(([code]) => code).toSorted());
    expect(normalSide(typeOf('1010'))).toBe('debit');
    expect(normalSide(typeOf('5000'))).toBe('debit');
    expect(normalSide(typeOf('2200'))).toBe('credit');
    expect(normalSide(typeOf('4000'))).toBe('credit');
    expect(() => typeOf('9999' as never)).toThrow('no account 9999');
  });
});

describe('the posting rules (blueprint §15)', () => {
  it('moves an invoice’s tax to what is owed the government, and takes it back', () => {
    const consumer = invoiceIssued('consumer', 9524n);
    expect(lines(consumer)).toEqual(['2400 debit 9524 ', '2200 credit 9524 ']);
    expect(lines(invoiceIssued('corporate', 7n))).toEqual(['2100 debit 7 ', '2200 credit 7 ']);
    expect(invoiceIssued('consumer', 0n)).toEqual([]);
    expect(lines(reversed(consumer))).toEqual(['2400 credit 9524 ', '2200 debit 9524 ']);
  });

  it('recognises revenue and its cost together, and each maker’s payable', () => {
    // The blueprint's worked example: ₹2,000 at 5%, a payout of ₹1,105.
    const entries = delivered(190_476n, [
      { artisan: 'a', amountMinor: 110_500n },
      { artisan: 'b', amountMinor: 20_000n },
    ]);
    expect(lines(entries)).toEqual([
      '2400 debit 190476 ',
      '4000 credit 190476 ',
      '5000 debit 130500 ',
      '2000 credit 110500 a',
      '2000 credit 20000 b',
    ]);
    expect(balanced(entries)).toBe(true);
    expect(lines(delivered(5n, []))).toEqual(['2400 debit 5 ', '4000 credit 5 ']);
  });

  it('settles a maker in full, an advance first', () => {
    expect(lines(released('a', 110_500n, 0n))).toEqual([
      '2000 debit 110500 a',
      '1010 credit 110500 ',
    ]);
    const netted = released('a', 110_500n, 10_000n);
    expect(lines(netted)).toEqual([
      '2000 debit 110500 a',
      '1200 credit 10000 a',
      '1010 credit 100500 ',
    ]);
    expect(balanced(netted)).toBe(true);
  });

  it('moves money between the two bank accounts', () => {
    expect(lines(reserveMoved('fund', 5n))).toEqual(['1010 debit 5 ', '1000 credit 5 ']);
    expect(lines(reserveMoved('release', 5n))).toEqual(['1000 debit 5 ', '1010 credit 5 ']);
  });
});

describe('days (DM-00 §07)', () => {
  it('counts in India', () => {
    expect(indiaDay(new Date('2026-12-07T18:29:59Z'))).toBe('2026-12-07');
    expect(indiaDay(new Date('2026-12-07T18:30:00Z'))).toBe('2026-12-08');
    expect(addDays('2026-12-28', 7)).toBe('2027-01-04');
    expect(addDays('2027-02-25', 7)).toBe('2027-03-04');
  });
});
