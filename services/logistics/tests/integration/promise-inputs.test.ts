import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { LogisticsDeps } from '../../src/application/deps.js';
import { promiseInputs } from '../../src/application/promise-inputs.js';
import {
  syncServiceability,
  type ServiceabilitySource,
} from '../../src/application/serviceability.js';

// What ENG-04 reads of SVC-11 (DM-18 §09; decision 0092). The couriers, pincodes, transit days and
// departures are invented (§B14; decision 0090: no real master exists yet).
const DATABASE = 'kalakar_logistics';
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-16T20:30:00.000Z');
const A = '019fc000-0000-7000-8000-0000000000a1';
const B = '019fc000-0000-7000-8000-0000000000b2';
const C = '019fc000-0000-7000-8000-0000000000c3';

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
const sync = (master: Master) => {
  clock = new Date(clock.getTime() + 60_000);
  return syncServiceability(deps(), { system: 'synthetic', fetch: () => Promise.resolve(master) });
};
const courier = (code: string) => ({
  code,
  name: `Synthetic courier ${code}`,
  supportsGround: true,
});
const row = (pincode: string, transitMin: number, transitMax: number) => ({
  pincode,
  serviceable: true,
  oda: false,
  transitMin,
  transitMax,
  zone: 'Z',
});
const sql = (text: string, params: readonly unknown[] = []) =>
  server.asSuperuser(DATABASE, text, params);

/** A departure as the calendar plans it: its weekday pinned, as DM-08 insists. */
async function departure(cluster: string, day: string, closure: string | null = null) {
  const id = newUuidV7();
  const weekday = ((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7) + 1;
  await sql(
    `INSERT INTO app.batch_departure
       (batch_departure_id, cluster_id, departure_date, generated_from_weekday, status,
        suppressed_by_closure_id, suppression_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      cluster,
      day,
      weekday,
      closure === null ? 'planned' : 'suppressed',
      closure,
      closure === null ? null : 'CAL.CLOSED',
    ],
  );
  return id;
}

beforeAll(async () => {
  server = await startPostgres(['DM-08']);
  pool = createPool(server.connection(DATABASE, 'kalakar_logistics_app'));
  await sql(
    `INSERT INTO app.courier (courier_id, courier_code, display_name, supports_ground) VALUES
       ($1, 'SYNTH_A', 'Synthetic courier SYNTH_A', true),
       ($2, 'SYNTH_B', 'Synthetic courier SYNTH_B', true),
       ($3, 'SYNTH_C', 'Synthetic courier SYNTH_C', true)`,
    [A, B, C],
  );
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

describe("a cluster's next departure", () => {
  it('is the first planned on or after the day, past a closure, and none when none is planned', async () => {
    const cluster = newUuidV7();
    const closure = newUuidV7();
    await sql(
      `INSERT INTO app.cluster_closure
         (cluster_closure_id, cluster_id, closed_from, closed_to, reason_code, note, recorded_by)
       VALUES ($1, $2, '2026-12-20', '2027-01-04', 'CAL.SNOW', 'Synthetic closure', 'user_test')`,
      [closure, cluster],
    );
    await departure(cluster, '2026-12-15');
    await departure(cluster, '2026-12-22', closure);
    await departure(cluster, '2026-12-29', closure);
    const open = await departure(cluster, '2027-01-05');
    await departure(cluster, '2027-01-12');
    const inputs = promiseInputs(pool);
    expect(await inputs.nextDeparture(cluster, '2026-12-16')).toEqual({
      departure: open,
      date: '2027-01-05',
    });
    // A departure on the day itself still counts.
    expect((await inputs.nextDeparture(cluster, '2027-01-05'))?.date).toBe('2027-01-05');
    expect(await inputs.nextDeparture(cluster, '2027-01-13')).toBeNull();
    expect(await inputs.nextDeparture(newUuidV7(), '2026-12-16')).toBeNull();
  });

  it('answers none to a cluster or a day of another shape, without asking the database', async () => {
    const inputs = promiseInputs(pool);
    expect(await inputs.nextDeparture('not-a-cluster', '2026-12-16')).toBeNull();
    expect(await inputs.nextDeparture(newUuidV7(), '16/12/2026')).toBeNull();
  });

  it('leaves a departure already used behind', async () => {
    const cluster = newUuidV7();
    const used = await departure(cluster, '2026-12-17');
    await sql(`UPDATE app.batch_departure SET status = 'used' WHERE batch_departure_id = $1`, [
      used,
    ]);
    const next = await departure(cluster, '2026-12-24');
    expect(await promiseInputs(pool).nextDeparture(cluster, '2026-12-16')).toEqual({
      departure: next,
      date: '2026-12-24',
    });
  });
});

describe('a pincode as the local master has it', () => {
  it('is nothing before the first sync', async () => {
    expect(await promiseInputs(pool).serviceability('560001')).toBeNull();
  });

  it("names the latest sync and every active courier's answer, a withdrawn one too", async () => {
    await sync([
      { courier: courier('SYNTH_A'), rows: [row('560001', 2, 4), row('560002', 3, 5)] },
      { courier: courier('SYNTH_B'), rows: [row('560001', 3, 6)] },
    ]);
    // The next night B no longer lists 560001: withdrawn, unserviceable, no transit.
    const latest = await sync([
      { courier: courier('SYNTH_A'), rows: [row('560001', 2, 4)] },
      { courier: courier('SYNTH_B'), rows: [row('560003', 1, 2)] },
    ]);
    expect(await promiseInputs(pool).serviceability('560001')).toEqual({
      sync: latest.sync,
      routes: [
        { courierId: A, serviceable: true, transitDaysMin: 2, transitDaysMax: 4 },
        { courierId: B, serviceable: false, transitDaysMin: 0, transitDaysMax: 0 },
      ],
    });
    expect(await promiseInputs(pool).serviceability('110001')).toEqual({
      sync: latest.sync,
      routes: [],
    });
  });

  it('leaves out a courier no longer active', async () => {
    const latest = await sync([
      { courier: courier('SYNTH_A'), rows: [row('400001', 2, 4)] },
      { courier: courier('SYNTH_C'), rows: [row('400001', 1, 1)] },
    ]);
    await sql(`UPDATE app.courier SET is_active = false WHERE courier_id = $1`, [C]);
    expect(await promiseInputs(pool).serviceability('400001')).toEqual({
      sync: latest.sync,
      routes: [{ courierId: A, serviceable: true, transitDaysMin: 2, transitDaysMax: 4 }],
    });
  });

  it('answers a pincode of another shape with no route, still naming the sync', async () => {
    const answer = await promiseInputs(pool).serviceability('056001');
    expect(answer?.routes).toEqual([]);
    expect(answer?.sync).toMatch(/^[0-9a-f-]{36}$/);
  });
});
