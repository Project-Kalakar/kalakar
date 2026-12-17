import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { LogisticsDeps } from '../../src/application/deps.js';
import {
  syncServiceability,
  type ServiceabilitySource,
} from '../../src/application/serviceability.js';
import {
  STAND_IN_COURIER,
  standInSource,
  standInWanted,
} from '../../src/infrastructure/serviceability-stand-in.js';

// Task 3.23's nightly sync (DM-08 T-08.09, T-08.10; decision 0090), against a labelled synthetic
// master: the couriers, pincodes and transit days below are invented (§B14) and exist only here.
const DATABASE = 'kalakar_logistics';
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-16T20:30:00.000Z');

const deps = (): LogisticsDeps => ({
  pool,
  access: () => {
    throw new Error('not asked');
  },
  clusters: () => {
    throw new Error('not asked');
  },
  pieces: () => {
    throw new Error('not asked');
  },
  production: false,
  now: () => clock,
});

type Master = Awaited<ReturnType<ServiceabilitySource['fetch']>>;
const source = (master: Master): ServiceabilitySource => ({
  system: 'synthetic',
  fetch: () => Promise.resolve(master),
});
const SAMPLE_A = { code: 'SYNTH_A', name: 'Synthetic courier A', supportsGround: true };
const SAMPLE_B = { code: 'SYNTH_B', name: 'Synthetic courier B', supportsGround: false };
const row = (pincode: string, over: Partial<Master[number]['rows'][number]> = {}) => ({
  pincode,
  serviceable: true,
  oda: false,
  transitMin: 2,
  transitMax: 4,
  zone: 'Z',
  ...over,
});
const sql = (text: string, params: readonly unknown[] = []) =>
  server.asSuperuser(DATABASE, text, params);
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : error;
  }
  return 'no refusal';
};

beforeAll(async () => {
  server = await startPostgres(['DM-08']);
  pool = createPool(server.connection(DATABASE, 'kalakar_logistics_app'));
  // Couriers are reference data the app cannot write: seeded here as the aggregator's would be.
  await server.asSuperuser(
    DATABASE,
    `INSERT INTO app.courier (courier_id, courier_code, display_name, supports_ground) VALUES
       ('019fc000-0000-7000-8000-0000000000a1', 'SYNTH_A', 'Synthetic courier A', true),
       ('019fc000-0000-7000-8000-0000000000b2', 'SYNTH_B', 'Synthetic courier B', false)`,
  );
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

describe('the nightly serviceability sync (3.23)', () => {
  it('records the couriers and pincodes of a first master, and counts every pincode as changed', async () => {
    const result = await syncServiceability(
      deps(),
      source([
        { courier: SAMPLE_A, rows: [row('900001'), row('900002', { oda: true, zone: 'ODA' })] },
        {
          courier: SAMPLE_B,
          rows: [row('900001', { serviceable: false, transitMin: 0, transitMax: 0 })],
        },
      ]),
    );
    expect(result).toEqual({
      sync: expect.any(String),
      pincodesSeen: 3,
      pincodesChanged: 3,
      pincodesWithdrawn: 0,
      couriersCovered: 2,
    });
    expect(
      await sql(
        `SELECT source_system, pincodes_seen, pincodes_changed, pincodes_withdrawn, couriers_covered,
                started_at, completed_at
           FROM app.serviceability_sync WHERE serviceability_sync_id = $1`,
        [result.sync],
      ),
    ).toEqual([
      {
        source_system: 'synthetic',
        pincodes_seen: 3,
        pincodes_changed: 3,
        pincodes_withdrawn: 0,
        couriers_covered: 2,
        started_at: clock,
        completed_at: clock,
      },
    ]);
    expect(
      await sql(
        `SELECT c.courier_code, p.pincode, p.is_serviceable, p.is_oda, p.transit_days_min,
                p.transit_days_max, p.zone_code, p.sourced_from_sync_id, p.last_confirmed_at
           FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
          ORDER BY c.courier_code, p.pincode`,
      ),
    ).toEqual([
      expect.objectContaining({
        courier_code: 'SYNTH_A',
        pincode: '900001',
        is_serviceable: true,
        transit_days_min: 2,
        transit_days_max: 4,
        sourced_from_sync_id: result.sync,
        last_confirmed_at: clock,
      }),
      expect.objectContaining({
        courier_code: 'SYNTH_A',
        pincode: '900002',
        is_oda: true,
        zone_code: 'ODA',
      }),
      expect.objectContaining({
        courier_code: 'SYNTH_B',
        pincode: '900001',
        is_serviceable: false,
        transit_days_min: 0,
      }),
    ]);
    expect(
      await sql(`SELECT courier_code, display_name, supports_ground FROM app.courier ORDER BY 1`),
    ).toEqual([
      { courier_code: 'SYNTH_A', display_name: 'Synthetic courier A', supports_ground: true },
      { courier_code: 'SYNTH_B', display_name: 'Synthetic courier B', supports_ground: false },
    ]);
  });

  it('counts only what changed, withdraws what a courier no longer serves, and confirms the rest', async () => {
    clock = new Date('2026-12-17T20:30:00.000Z');
    const result = await syncServiceability(
      deps(),
      source([
        { courier: SAMPLE_A, rows: [row('900001', { transitMax: 5 })] },
        {
          courier: SAMPLE_B,
          rows: [row('900001', { serviceable: false, transitMin: 0, transitMax: 0 })],
        },
      ]),
    );
    expect(result).toMatchObject({
      // Two in the master, and the one withdrawn, which was looked at too.
      pincodesSeen: 3,
      pincodesChanged: 2,
      pincodesWithdrawn: 1,
      couriersCovered: 2,
    });
    expect(
      await sql(
        `SELECT c.courier_code, p.pincode, p.is_serviceable, p.transit_days_max,
                p.sourced_from_sync_id, p.last_confirmed_at
           FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
          ORDER BY c.courier_code, p.pincode`,
      ),
    ).toEqual([
      {
        courier_code: 'SYNTH_A',
        pincode: '900001',
        is_serviceable: true,
        transit_days_max: 5,
        sourced_from_sync_id: result.sync,
        last_confirmed_at: clock,
      },
      {
        courier_code: 'SYNTH_A',
        pincode: '900002',
        is_serviceable: false,
        transit_days_max: 0,
        sourced_from_sync_id: result.sync,
        last_confirmed_at: clock,
      },
      {
        courier_code: 'SYNTH_B',
        pincode: '900001',
        is_serviceable: false,
        transit_days_max: 0,
        sourced_from_sync_id: result.sync,
        last_confirmed_at: clock,
      },
    ]);
  });

  it('changes nothing when the master is the same', async () => {
    clock = new Date('2026-12-18T20:30:00.000Z');
    const result = await syncServiceability(
      deps(),
      source([
        { courier: SAMPLE_A, rows: [row('900001', { transitMax: 5 })] },
        {
          courier: SAMPLE_B,
          rows: [row('900001', { serviceable: false, transitMin: 0, transitMax: 0 })],
        },
      ]),
    );
    expect(result).toMatchObject({ pincodesSeen: 2, pincodesChanged: 0, pincodesWithdrawn: 0 });
  });

  it.each([
    ['an empty master', []],
    ['a courier with no pincode', [{ courier: SAMPLE_A, rows: [] }]],
    ['a pincode that is not one', [{ courier: SAMPLE_A, rows: [row('09001')] }]],
    [
      'a serviceable pincode with no transit',
      [{ courier: SAMPLE_A, rows: [row('900003', { transitMin: 0 })] }],
    ],
    [
      'an unserviceable pincode with a transit',
      [{ courier: SAMPLE_A, rows: [row('900003', { serviceable: false })] }],
    ],
    [
      'an unserviceable pincode with only its longest transit',
      [
        {
          courier: SAMPLE_A,
          rows: [row('900003', { serviceable: false, transitMin: 0, transitMax: 3 })],
        },
      ],
    ],
    [
      'a transit that ends before it starts',
      [{ courier: SAMPLE_A, rows: [row('900003', { transitMin: 5, transitMax: 3 })] }],
    ],
    ['a zone of another shape', [{ courier: SAMPLE_A, rows: [row('900003', { zone: 'zone-1' })] }]],
    [
      'a courier code of another shape',
      [{ courier: { ...SAMPLE_A, code: 'synth' }, rows: [row('900003')] }],
    ],
    [
      'a pincode twice for one courier',
      [{ courier: SAMPLE_A, rows: [row('900003'), row('900003')] }],
    ],
  ])('refuses %s whole, and records nothing', async (_what, master) => {
    const before = await sql('SELECT count(*)::int AS n FROM app.serviceability_sync');
    expect(await codeOf(syncServiceability(deps(), source(master as Master)))).toBe(
      'LOGISTICS.BAD_MASTER',
    );
    expect(await sql('SELECT count(*)::int AS n FROM app.serviceability_sync')).toEqual(before);
  });

  it('records a night that withdraws more than it keeps, counting what it withdrew as examined', async () => {
    // DM-08 refuses a run that "changed more pincodes than it looked at": a pincode withdrawn was
    // looked at, against what was held, so it is seen as well as changed (found by ENG-04's inputs).
    clock = new Date('2026-12-19T20:30:00.000Z');
    await syncServiceability(
      deps(),
      source([{ courier: SAMPLE_A, rows: [row('910001'), row('910002'), row('910003')] }]),
    );
    clock = new Date('2026-12-20T20:30:00.000Z');
    const result = await syncServiceability(
      deps(),
      source([{ courier: SAMPLE_A, rows: [row('910004')] }]),
    );
    const listedBefore = await sql(
      `SELECT count(*)::int AS n FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
        WHERE c.courier_code = 'SYNTH_A' AND p.is_serviceable AND p.pincode <> '910004'
          AND p.sourced_from_sync_id <> $1`,
      [result.sync],
    );
    expect(listedBefore).toEqual([{ n: 0 }]);
    expect(result.pincodesWithdrawn).toBeGreaterThanOrEqual(3);
    expect(result).toMatchObject({
      pincodesSeen: 1 + result.pincodesWithdrawn,
      pincodesChanged: 1 + result.pincodesWithdrawn,
    });
  });

  it('refuses a master naming a courier nobody seeded, and records nothing', async () => {
    const before = await sql('SELECT count(*)::int AS n FROM app.serviceability_sync');
    expect(
      await codeOf(
        syncServiceability(
          deps(),
          source([
            { courier: SAMPLE_A, rows: [row('900001', { transitMax: 5 })] },
            { courier: { ...SAMPLE_A, code: 'SYNTH_C' }, rows: [row('900003')] },
          ]),
        ),
      ),
    ).toBe('LOGISTICS.UNKNOWN_COURIER');
    expect(await sql('SELECT count(*)::int AS n FROM app.serviceability_sync')).toEqual(before);
  });
});

describe('the development stand-in for the pincode master (decision 0096)', () => {
  it('is asked for by name, and never in production', () => {
    expect(standInWanted({}, false)).toBe(false);
    expect(standInWanted({ LOGISTICS_SERVICEABILITY: ' ' }, true)).toBe(false);
    expect(standInWanted({ LOGISTICS_SERVICEABILITY: 'stand-in' }, false)).toBe(true);
    expect(() => standInWanted({ LOGISTICS_SERVICEABILITY: 'stand-in' }, true)).toThrow(
      /development only/,
    );
    expect(() => standInWanted({ LOGISTICS_SERVICEABILITY: 'aggregator' }, false)).toThrow(
      /only "stand-in"/,
    );
  });

  it("passes DM-08's own rules once its courier is seeded, served and unserved pincodes alike", async () => {
    await sql(
      `INSERT INTO app.courier (courier_id, courier_code, display_name, supports_ground)
       VALUES ('019fc000-0000-7000-8000-0000000000c3', $1, $2, true)`,
      [STAND_IN_COURIER.code, STAND_IN_COURIER.name],
    );
    clock = new Date(clock.getTime() + 86_400_000);
    const result = await syncServiceability(deps(), standInSource());
    expect(result).toMatchObject({ pincodesWithdrawn: 0, couriersCovered: 1 });
    expect(result.pincodesSeen).toBeGreaterThanOrEqual(8);
    const rows = await sql(
      `SELECT p.pincode, p.is_serviceable, p.transit_days_min, p.transit_days_max
         FROM app.pincode_serviceability p JOIN app.courier c USING (courier_id)
        WHERE c.courier_code = $1 AND p.pincode = ANY($2::text[]) ORDER BY p.pincode`,
      [STAND_IN_COURIER.code, ['190001', '560038']],
    );
    expect(rows).toEqual([
      { pincode: '190001', is_serviceable: false, transit_days_min: 0, transit_days_max: 0 },
      { pincode: '560038', is_serviceable: true, transit_days_min: 2, transit_days_max: 5 },
    ]);
    const [sync] = await sql(
      'SELECT source_system FROM app.serviceability_sync WHERE serviceability_sync_id = $1',
      [result.sync],
    );
    expect(sync).toEqual({ source_system: 'stand-in' });
  });
});
