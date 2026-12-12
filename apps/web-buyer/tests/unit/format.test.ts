import { describe, expect, it } from '@jest/globals';
import { badgeOf, makerLine, priceLine } from '../../src/lib/card';
import { code, date, grams, month, norm, rupees, size } from '../../src/lib/format';

// The design's helpers (kalakar-data.js), as the site formats things (README §9).
describe('formatting', () => {
  it('writes whole rupees in Indian grouping, sizes, weights and codes as the design does', () => {
    expect(rupees(14800)).toBe('₹14,800');
    expect(rupees(1250000)).toBe('₹12,50,000');
    expect(size({ length: 182, width: 120, height: 64 })).toBe('182 × 120 × 64 mm');
    expect(grams(1350)).toBe('1,350 g');
    expect(code('K7MX29QDH4RA')).toBe('K7MX-29QD-H4RA');
  });

  it('dates an instant by its India calendar day', () => {
    expect(date('2026-12-02')).toBe('2 Dec 2026');
    // 20:00 UTC on 1 Dec is already 2 Dec in India.
    expect(date('2026-12-01T20:00:00.000Z')).toBe('2 Dec 2026');
    expect(month('2026-11-30T20:00:00.000Z')).toBe('Dec 2026');
    expect(date(null)).toBe('');
  });

  it('tidies a code as it is typed: uppercase, O to 0, I and L to 1, U to V, at most 12', () => {
    expect(norm('cq31-rexg rj15')).toBe('CQ31REXGRJ15');
    expect(norm('OIL u')).toBe('011V');
    expect(norm('ABCDEFGHJKMNPQRST')).toBe('ABCDEFGHJKMN');
    expect(norm('!@#')).toBe('');
  });
});

describe('a card’s lines', () => {
  it('says the price or when it found a home, and "Maker not shown" for a hidden maker', () => {
    expect(priceLine({ availability: 'available', priceRupees: 5200, soldAt: null })).toBe(
      '₹5,200',
    );
    expect(
      priceLine({ availability: 'sold', priceRupees: 5200, soldAt: '2026-11-03T10:00:00.000Z' }),
    ).toBe('Found a home · Nov 2026');
    expect(makerLine({ maker: null })).toBe('Maker not shown');
    expect(
      makerLine({
        maker: {
          artisan: 'artisan_01J0000000000000000000000A',
          name: 'Sample Maker',
          village: 'Sample village',
        },
      }),
    ).toBe('Sample Maker · Sample village');
    expect([
      badgeOf({ availability: 'available' }),
      badgeOf({ availability: 'reserved' }),
      badgeOf({ availability: 'sold' }),
    ]).toEqual(['One of one', 'Reserved', 'Found a home']);
  });
});
