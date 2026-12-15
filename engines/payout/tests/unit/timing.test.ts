import { describe, expect, it } from '@jest/globals';
import { promiseOf, timingOf } from '../../src/domain/timing.js';

// payout.timing@1 as DM-18 seeds it: seven days, released at 11:00 in India.
const SEEDED = {
  days_after_delivery: 7,
  release_time_ist: '11:00',
  coverage_window_days: 14,
  coverage_alert_bp: null,
  transfer_retry_limit: null,
  sources: ['blueprint-11', 'blueprint-15', 'dm-00-20'],
};

describe('timingOf', () => {
  it("reads the version's days and release time", () => {
    expect(timingOf(SEEDED)).toEqual({ daysAfterDelivery: 7, releaseTimeIst: '11:00' });
  });

  it.each([
    ['no days', { ...SEEDED, days_after_delivery: undefined }],
    ['days as text', { ...SEEDED, days_after_delivery: '7' }],
    ['part of a day', { ...SEEDED, days_after_delivery: 6.5 }],
    ['more than seven days', { ...SEEDED, days_after_delivery: 8 }],
    ['no days at all', { ...SEEDED, days_after_delivery: 0 }],
    ['a time that is not HH:MM', { ...SEEDED, release_time_ist: '11.00' }],
    ['an hour past 23', { ...SEEDED, release_time_ist: '24:00' }],
    ['not an object', null],
  ])('refuses a body with %s', (_what, body) => {
    expect(() => timingOf(body)).toThrow(expect.objectContaining({ code: 'PAYOUT.BAD_TIMING' }));
  });
});

describe('promiseOf', () => {
  const seven = { daysAfterDelivery: 7, releaseTimeIst: '11:00' };

  it("counts the days from the India day the object arrived, and releases at India's 11:00", () => {
    // 1 December 2026, 15:00 in India.
    expect(promiseOf(new Date('2026-12-01T09:30:00.000Z'), seven)).toEqual({
      dueOn: '2026-12-08',
      dueAt: new Date('2026-12-08T05:30:00.000Z'),
    });
  });

  it("takes India's day, not UTC's, either side of India's midnight", () => {
    // 2 December 00:10 in India is still 1 December in UTC.
    expect(promiseOf(new Date('2026-12-01T18:40:00.000Z'), seven).dueOn).toBe('2026-12-09');
    // 1 December 23:50 in India.
    expect(promiseOf(new Date('2026-12-01T18:20:00.000Z'), seven).dueOn).toBe('2026-12-08');
  });

  it('crosses a month and a year', () => {
    expect(promiseOf(new Date('2026-12-28T06:00:00.000Z'), seven)).toEqual({
      dueOn: '2027-01-04',
      dueAt: new Date('2027-01-04T05:30:00.000Z'),
    });
  });

  it('follows a shorter version, and its release time', () => {
    expect(
      promiseOf(new Date('2026-12-01T09:30:00.000Z'), {
        daysAfterDelivery: 1,
        releaseTimeIst: '09:15',
      }),
    ).toEqual({ dueOn: '2026-12-02', dueAt: new Date('2026-12-02T03:45:00.000Z') });
  });
});
