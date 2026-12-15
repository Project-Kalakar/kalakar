import { describe, expect, it } from '@jest/globals';
import { bandsOf, rangeFor, subjectOf, withCraftBand } from '../../src/domain/bands.js';

// pricing.bands@1 as DM-18 seeds it from blueprint §16. The crafts below are invented.
const SEEDED = {
  bands: [
    {
      class: 'embroidery_painting',
      basis: 'artisan_payout',
      multiplier_min_bp: 20000,
      multiplier_max_bp: 25000,
    },
    { class: 'gourmet', basis: 'unit_cost', multiplier_min_bp: 18000, multiplier_max_bp: 22000 },
  ],
  floor_minor: 80000,
  currency_code: 'INR',
  craft_band: {},
  rounding: null,
  channel_adjustments: null,
  margin_floor_bp: null,
  sources: ['blueprint-16', 'dm-00-20'],
};
const CRAFT = 'craft_01KCX0000000000000000000A1';
const OTHER = 'craft_01KCX0000000000000000000B2';

describe('bandsOf', () => {
  it("reads the version's bands, floor and map", () => {
    expect(bandsOf({ ...SEEDED, craft_band: { [CRAFT]: 'gourmet' } })).toEqual({
      bands: [
        { class: 'embroidery_painting', basis: 'artisan_payout', minBp: 20000, maxBp: 25000 },
        { class: 'gourmet', basis: 'unit_cost', minBp: 18000, maxBp: 22000 },
      ],
      floorMinor: 80000n,
      craftBand: { [CRAFT]: 'gourmet' },
    });
  });

  it.each([
    ['not an object', null],
    ['no bands', { ...SEEDED, bands: [] }],
    ['a band with no class', { ...SEEDED, bands: [{ ...SEEDED.bands[0], class: undefined }] }],
    ['a basis not of DM-18', { ...SEEDED, bands: [{ ...SEEDED.bands[0], basis: 'cost' }] }],
    [
      'a multiplier as text',
      { ...SEEDED, bands: [{ ...SEEDED.bands[0], multiplier_min_bp: '20000' }] },
    ],
    [
      'a top under its bottom',
      { ...SEEDED, bands: [{ ...SEEDED.bands[0], multiplier_max_bp: 19999 }] },
    ],
    [
      'part of a basis point',
      { ...SEEDED, bands: [{ ...SEEDED.bands[0], multiplier_max_bp: 25000.5 }] },
    ],
    ['a floor in part rupees', { ...SEEDED, floor_minor: 80050 }],
    ['a map to no class', { ...SEEDED, craft_band: { [CRAFT]: 'pottery' } }],
  ])('refuses a body with %s', (_what, body) => {
    expect(() => bandsOf(body)).toThrow(expect.objectContaining({ code: 'PRICING.BAD_RULE' }));
  });
});

describe('rangeFor', () => {
  const band = { class: 'x', basis: 'artisan_payout' as const, minBp: 20000, maxBp: 25000 };

  it('multiplies the payout by the band', () => {
    expect(rangeFor(100000n, band)).toEqual({ minMinor: 200000n, maxMinor: 250000n });
  });

  it('keeps both ends inside the band, to the whole rupee', () => {
    // ₹333.33 × 2 = ₹666.66, up to ₹667; × 2.5 = ₹833.325, down to ₹833.
    expect(rangeFor(33333n, band)).toEqual({ minMinor: 66700n, maxMinor: 83300n });
  });

  it('keeps an exact rupee exact', () => {
    expect(rangeFor(40000n, { ...band, minBp: 17000, maxBp: 17000 })).toEqual({
      minMinor: 68000n,
      maxMinor: 68000n,
    });
  });
});

describe('withCraftBand and subjectOf', () => {
  it("changes only the map, keeping the blueprint's figures and sources", () => {
    const next = withCraftBand(SEEDED, { [CRAFT]: 'embroidery_painting' });
    expect(next).toEqual({ ...SEEDED, craft_band: { [CRAFT]: 'embroidery_painting' } });
    expect(SEEDED.craft_band).toEqual({});
  });

  it('names the version and exactly that map, whatever order it was written in', () => {
    const one = withCraftBand(SEEDED, { [CRAFT]: 'gourmet', [OTHER]: 'embroidery_painting' });
    const two = withCraftBand(SEEDED, { [OTHER]: 'embroidery_painting', [CRAFT]: 'gourmet' });
    expect(subjectOf(2, one)).toBe(subjectOf(2, two));
    expect(subjectOf(2, one)).toMatch(/^pricing\.bands@2:[0-9a-f]{64}$/);
    expect(subjectOf(3, one)).not.toBe(subjectOf(2, one));
    expect(subjectOf(2, withCraftBand(SEEDED, { [CRAFT]: 'embroidery_painting' }))).not.toBe(
      subjectOf(2, one),
    );
  });
});
