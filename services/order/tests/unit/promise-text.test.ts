import { describe, expect, it } from '@jest/globals';
import { longDay, promiseText } from '../../src/domain/promise-text.js';

// The promise in the buyer's words (DM-12 §06; decision 0093). The dates are synthetic.
describe('the promise as the buyer reads it', () => {
  it('names the weekday, the date and the month', () => {
    expect(longDay('2026-12-23')).toBe('Wednesday 23 December');
    expect(longDay('2027-01-01')).toBe('Friday 1 January');
  });

  it('gives a range within a month with the month once', () => {
    expect(
      promiseText({
        dispatchBy: '2026-12-23',
        deliveryEarliest: '2026-12-25',
        deliveryLatest: '2026-12-28',
      }),
    ).toBe(
      'Dispatched by Wednesday 23 December. Delivered between Friday 25 and Monday 28 December.',
    );
  });

  it('names both months of a range across a month or a year', () => {
    expect(
      promiseText({
        dispatchBy: '2026-12-29',
        deliveryEarliest: '2026-12-31',
        deliveryLatest: '2027-01-02',
      }),
    ).toBe(
      'Dispatched by Tuesday 29 December. Delivered between Thursday 31 December and Saturday 2 January.',
    );
  });

  it('gives one day when the range is one day', () => {
    expect(
      promiseText({
        dispatchBy: '2026-12-23',
        deliveryEarliest: '2026-12-25',
        deliveryLatest: '2026-12-25',
      }),
    ).toBe('Dispatched by Wednesday 23 December. Delivered on Friday 25 December.');
  });
});
