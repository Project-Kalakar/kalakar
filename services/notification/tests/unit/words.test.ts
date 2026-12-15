import { describe, expect, it } from '@jest/globals';
import { defaultLocale, minuteOfDay, quietUntil } from '../../src/application/births.js';
import { render, renderedSha256 } from '../../src/application/rules.js';
import { dedupKeyOf, sendKeyOf } from '../../src/application/store.js';

// Labelled sample words and figures (DM-16 §04: fixture values are not policy).

describe('rendering a template (DM-16 §05)', () => {
  const params = [
    { name: 'piece', value: 'piece_0ABCDEFGHJKMNPQRSTVWXYZ0' },
    { name: 'amount_minor', value: '250000' },
  ];

  it('fills every placeholder with its value, as it is', () => {
    expect(render('Sample: {{piece}} sold for {{amount_minor}} paise', params)).toBe(
      'Sample: piece_0ABCDEFGHJKMNPQRSTVWXYZ0 sold for 250000 paise',
    );
    expect(render('नमूना {{piece}}', params)).toBe('नमूना piece_0ABCDEFGHJKMNPQRSTVWXYZ0');
    expect(render('No placeholder at all', params)).toBe('No placeholder at all');
    expect(render('{{piece}} and {{piece}}', params)).toBe(
      'piece_0ABCDEFGHJKMNPQRSTVWXYZ0 and piece_0ABCDEFGHJKMNPQRSTVWXYZ0',
    );
  });

  it('refuses a placeholder no parameter fills, and one written wrongly, rather than send it', () => {
    expect(render('Sample: {{piece}} for {{buyer}}', params)).toBeNull();
    expect(render('Sample: {{Piece}}', params)).toBeNull();
    expect(render('Sample: {{ piece }}', params)).toBeNull();
    expect(render('Sample: {{piece}', params)).toBeNull();
    expect(render('Sample: piece}}', params)).toBeNull();
  });

  it('records what was rendered by the SHA-256 of its UTF-8 bytes', () => {
    expect(renderedSha256('नमूना')).toBe(
      'e2777b44b2a554b0bce0e56282f5a43612936bc14f979886223c184169b5e791',
    );
    expect(renderedSha256('Sample')).not.toBe(renderedSha256('Sample '));
  });
});

describe('the derived keys (DM-16 §07, §08)', () => {
  it('are the validators’ own forms', () => {
    expect(dedupKeyOf('e', 'p', 'piece_news')).toBe('e/p/piece_news');
    expect(sendKeyOf('n', 'whatsapp', 'hub.qc_failed', 12)).toBe('n/whatsapp/hub.qc_failed@12');
  });
});

describe("quiet hours, in the person's own time (DM-16 §06, R07)", () => {
  const night = { start_minute: 1320, end_minute: 420 }; // 22:00 to 07:00, a sample
  const day = { start_minute: 780, end_minute: 840 }; // 13:00 to 14:00, a sample

  it('reads the minute of the day where the person is', () => {
    const instant = new Date('2026-12-15T17:30:00.000Z');
    expect(minuteOfDay(instant, 'Asia/Kolkata')).toBe(23 * 60);
    expect(minuteOfDay(instant, 'Asia/Dubai')).toBe(21 * 60 + 30);
    expect(minuteOfDay(instant, 'UTC')).toBe(17 * 60 + 30);
  });

  it('holds until the hours end, across midnight, and not outside them', () => {
    expect(quietUntil(night, new Date('2026-12-15T17:30:20.000Z'), 'Asia/Kolkata')).toEqual(
      new Date('2026-12-16T01:30:00.000Z'),
    );
    expect(quietUntil(night, new Date('2026-12-15T22:00:00.000Z'), 'Asia/Kolkata')).toEqual(
      new Date('2026-12-16T01:30:00.000Z'),
    );
    // 22:00 is inside; 07:00 is not; 21:59 is not.
    expect(quietUntil(night, new Date('2026-12-15T16:30:00.000Z'), 'Asia/Kolkata')).toEqual(
      new Date('2026-12-16T01:30:00.000Z'),
    );
    expect(quietUntil(night, new Date('2026-12-16T01:30:00.000Z'), 'Asia/Kolkata')).toBeNull();
    expect(quietUntil(night, new Date('2026-12-15T16:29:00.000Z'), 'Asia/Kolkata')).toBeNull();
    // The same instant is day in Dubai, an hour and a half behind.
    expect(quietUntil(night, new Date('2026-12-15T17:30:00.000Z'), 'Asia/Dubai')).toBeNull();
    expect(quietUntil(day, new Date('2026-12-15T07:45:00.000Z'), 'Asia/Kolkata')).toEqual(
      new Date('2026-12-15T08:30:00.000Z'),
    );
    expect(quietUntil(undefined, new Date('2026-12-15T17:30:00.000Z'), 'Asia/Kolkata')).toBeNull();
  });

  it('writes to a maker in Hindi, and to everyone else in English, until they choose', () => {
    expect(defaultLocale('artisan')).toBe('hi_IN');
    expect(['buyer', 'staff', 'corporate_contact'].map((k) => defaultLocale(k as 'buyer'))).toEqual(
      ['en_IN', 'en_IN', 'en_IN'],
    );
  });
});
