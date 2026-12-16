import { describe, expect, it } from '@jest/globals';
import type { CourierRoute, PieceLocation, PromisePath } from '@kalakar/contracts';
import {
  addDays,
  deliveryRange,
  istDay,
  pathOf,
  piecePromise,
  readPolicy,
  slowestOf,
} from '../../src/domain/promise.js';

// promise.policy@1 as DM-18 seeds it (D-26's paths). Transit days and departures are synthetic.
const SEEDED = {
  path_hours: { hub_held: [24, 48], village_held: [168, 168], made_to_order: [240, 504] },
  hub_queue_threshold: null,
  confirmation_sla_days: null,
  low_confidence_bp: null,
  confidence_weights: null,
  sources: ['d-26', 'd-27'],
};
const policy = readPolicy(SEEDED);
// 10:30 in India on Wednesday 16 December 2026.
const NOW = new Date('2026-12-16T05:00:00Z');
const route = (over: Partial<CourierRoute>): CourierRoute => ({
  courierId: 'c',
  serviceable: true,
  transitDaysMin: 2,
  transitDaysMax: 4,
  ...over,
});
const codeOf = (attempt: () => unknown) => {
  try {
    attempt();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'no error';
};

describe('promise.policy', () => {
  it('reads the paths DM-18 seeds', () => {
    expect(policy).toEqual({
      hub_held: [24, 48],
      village_held: [168, 168],
      made_to_order: [240, 504],
    });
  });

  it.each([
    ['no paths', { ...SEEDED, path_hours: undefined }],
    ['a path missing', { ...SEEDED, path_hours: { hub_held: [24, 48], village_held: [168, 168] } }],
    ['a pair backwards', { ...SEEDED, path_hours: { ...SEEDED.path_hours, hub_held: [48, 24] } }],
    ['a zero', { ...SEEDED, path_hours: { ...SEEDED.path_hours, hub_held: [0, 48] } }],
    ['a fraction', { ...SEEDED, path_hours: { ...SEEDED.path_hours, hub_held: [24, 48.5] } }],
    ['three figures', { ...SEEDED, path_hours: { ...SEEDED.path_hours, hub_held: [24, 36, 48] } }],
    ['not an object', null],
  ])('refuses %s', (_name, body) => {
    expect(codeOf(() => readPolicy(body))).toBe('PROMISE.NO_POLICY');
  });
});

describe('days in India', () => {
  it('turns at 18:30 UTC, the midnight of India', () => {
    expect(istDay(new Date('2026-12-16T18:29:59.999Z'))).toBe('2026-12-16');
    expect(istDay(new Date('2026-12-16T18:30:00.000Z'))).toBe('2026-12-17');
  });

  it('adds days across a month and a year', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2027-02-27', 2)).toBe('2027-03-01');
  });
});

describe('the path a piece takes now (decision 0092)', () => {
  it.each<[PromisePath, PieceLocation, PromisePath]>([
    ['hub_held', 'at_hub', 'hub_held'],
    ['village_held', 'at_hub', 'hub_held'],
    ['village_held', 'with_artisan', 'village_held'],
    ['village_held', 'in_transit_inbound', 'village_held'],
    ['hub_held', 'with_artisan', 'hub_held'],
    ['made_to_order', 'with_artisan', 'made_to_order'],
  ])('%s and %s take the %s path', (stockPosture, location, path) => {
    expect(pathOf({ stockPosture, location })).toBe(path);
  });

  it.each<PieceLocation>(['with_courier', 'with_customer', 'in_transit_return', 'unknown'])(
    'promises nothing for a piece %s',
    (location) => {
      expect(codeOf(() => pathOf({ stockPosture: 'hub_held', location }))).toBe(
        'PROMISE.NOT_PROMISABLE',
      );
    },
  );
});

describe("a piece's dispatch-by day", () => {
  it("is now plus the path's latest hours, as a day in India", () => {
    expect(piecePromise(NOW, policy, 'piece_a', 'hub_held', null)).toEqual({
      piece: 'piece_a',
      path: 'hub_held',
      departure: null,
      dispatchBy: '2026-12-18',
    });
    expect(piecePromise(NOW, policy, 'piece_m', 'made_to_order', null).dispatchBy).toBe(
      '2027-01-06',
    );
  });

  it("waits, in the village, for the later of seven days and the cluster's next departure", () => {
    const soon = { departure: 'slot-1', date: '2026-12-22' };
    expect(piecePromise(NOW, policy, 'piece_v', 'village_held', soon)).toEqual({
      piece: 'piece_v',
      path: 'village_held',
      departure: soon,
      dispatchBy: '2026-12-23',
    });
    // A closure took the weeks before away: the departure decides.
    const late = { departure: 'slot-2', date: '2027-01-12' };
    expect(piecePromise(NOW, policy, 'piece_v', 'village_held', late).dispatchBy).toBe(
      '2027-01-12',
    );
  });

  it('names no departure off the village path, and refuses a village piece with none', () => {
    const slot = { departure: 'slot-1', date: '2026-12-22' };
    expect(piecePromise(NOW, policy, 'piece_a', 'hub_held', slot).departure).toBeNull();
    expect(codeOf(() => piecePromise(NOW, policy, 'piece_v', 'village_held', null))).toBe(
      'PROMISE.NO_DEPARTURE',
    );
  });

  it('crosses into the next day when the hours end after midnight in India', () => {
    // 23:00 in India: 48 hours on is 23:00 two days later, still that day.
    const evening = new Date('2026-12-16T17:30:00Z');
    expect(piecePromise(evening, policy, 'p', 'hub_held', null).dispatchBy).toBe('2026-12-18');
    const night = new Date('2026-12-16T18:45:00Z');
    expect(piecePromise(night, policy, 'p', 'hub_held', null).dispatchBy).toBe('2026-12-19');
  });
});

describe('several pieces, and the courier', () => {
  const day = (piece: string, dispatchBy: string) => ({
    piece,
    path: 'hub_held' as const,
    departure: null,
    dispatchBy,
  });

  it('quotes the slowest, and of two as slow the first asked for', () => {
    expect(
      slowestOf([day('a', '2026-12-18'), day('b', '2026-12-23'), day('c', '2026-12-23')]).piece,
    ).toBe('b');
    expect(slowestOf([day('a', '2026-12-18')]).piece).toBe('a');
  });

  it("runs from the fastest courier's least transit to the slowest's most", () => {
    expect(
      deliveryRange('2026-12-23', [
        route({ transitDaysMin: 3, transitDaysMax: 5 }),
        route({ transitDaysMin: 2, transitDaysMax: 4 }),
      ]),
    ).toEqual({ earliest: '2026-12-25', latest: '2026-12-28' });
  });

  it('reads only couriers that deliver there, and none is no promise', () => {
    expect(
      deliveryRange('2026-12-23', [
        route({ serviceable: false, transitDaysMin: 0, transitDaysMax: 0 }),
        route({ transitDaysMin: 4, transitDaysMax: 6 }),
      ]),
    ).toEqual({ earliest: '2026-12-27', latest: '2026-12-29' });
    expect(
      deliveryRange('2026-12-23', [
        route({ serviceable: false, transitDaysMin: 0, transitDaysMax: 0 }),
      ]),
    ).toBeNull();
    expect(deliveryRange('2026-12-23', [])).toBeNull();
  });
});
