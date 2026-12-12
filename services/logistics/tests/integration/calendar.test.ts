import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { createPool, type Pool } from '@kalakar/db';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import {
  NotPermitted,
  type AccessContract,
  type AccessRequest,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { calendar } from '../../src/application/calendar.js';

// The cluster calendar (task 2.01, DM-08 §03). Every cluster, courier and person is invented, and
// the closure code is a labelled synthetic one (decision 0072).
const DATABASE = 'kalakar_logistics';
const CODE = 'CAL.SYNTHETIC_CLOSURE';
const person = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
});
const coordinator = person();
/** Not a test account. */
const real = person();
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
let database: TestPostgres | undefined;
let pool: Pool;

// Wednesday 6 January 2027, ten in the morning in India.
const START = new Date('2027-01-06T04:30:00.000Z');
const daysLater = (n: number) => new Date(START.getTime() + n * 86_400_000);
let clock = START;
let rhythm: { id: string; name: string; batchWeekday: number; active: boolean }[] = [];

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission } = request;
    if (permission === denied || ![coordinator, real].some((p) => p.actor === caller.actor)) {
      return Promise.resolve({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    }
    return Promise.resolve({
      kind: 'permit',
      authority: {
        context: {
          actor: caller.actor,
          correlationId: caller.correlationId,
          isSynthetic: caller.actor !== real.actor,
        },
        permissionUsed: permission,
        granted: { via: 'direct_grant' },
        elevation: { kind: 'none' },
      },
    });
  },
};
const service = (production = false) =>
  calendar({
    pool,
    access: () => access,
    clusters: () => ({ clusters: () => Promise.resolve(rhythm) }),
    production,
    now: () => clock,
  });
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];
/** A cluster whose batch leaves on Tuesdays. */
function tuesdays(active = true): string {
  const id = newUuidV7();
  rhythm = [{ id, name: 'Sample valley', batchWeekday: 2, active }];
  return id;
}
const closureOf = (clusterId: string, closedFrom: string, closedTo: string) => ({
  closure: newUuidV7(),
  clusterId,
  closedFrom,
  closedTo,
  reasonCode: CODE,
  note: 'A sample closure (placeholder)',
});
const statuses = async (clusterId: string) =>
  (await service().calendar(coordinator, clusterId)).departures.map(({ date, status }) => [
    date,
    status,
  ]);
const audits = async (closure: string) =>
  (
    await sql(
      `SELECT envelope -> 'payload' AS p FROM app.outbox WHERE event_type = 'AuditRecorded'
         AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id`,
      [closure],
    )
  ).map(({ p }) => p as { action: string; permission_used: string });

beforeAll(async () => {
  database = await startPostgres(['DM-08']);
  pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
}, 120_000);
afterAll(async () => {
  await pool.end();
  await database?.stop();
});
beforeEach(() => {
  clock = START;
  asked = [];
  denied = undefined;
});

describe('the calendar of departures (2.01, DM-08 §03)', () => {
  it('holds twenty-six weeks of the cluster’s own weekday from today, and only tops them up', async () => {
    const cluster = tuesdays();
    await service().extend();
    const first = await statuses(cluster);
    expect(first).toHaveLength(26);
    expect(first[0]).toEqual(['2027-01-12', 'planned']);
    expect(first.at(-1)).toEqual(['2027-07-06', 'planned']);
    await service().extend();
    expect(await statuses(cluster)).toEqual(first);
    // A week on, one slot has gone by and one is added at the far end.
    clock = daysLater(7);
    await service().extend();
    const later = await statuses(cluster);
    expect(later[0]).toEqual(['2027-01-19', 'planned']);
    expect(later.at(-1)).toEqual(['2027-07-13', 'planned']);
    expect(later).toHaveLength(26);
  });

  it('counts today by India’s calendar day', async () => {
    const cluster = tuesdays();
    // 20:00 UTC on Tuesday 12 January is already Wednesday in India: this week's batch has gone.
    clock = new Date('2027-01-12T20:00:00.000Z');
    await service().extend();
    expect((await statuses(cluster))[0]).toEqual(['2027-01-19', 'planned']);
  });

  it('never re-dates a slot when the weekday changes: the new day begins the week after the last one', async () => {
    const cluster = tuesdays();
    await service().extend();
    const before = await statuses(cluster);
    rhythm = [{ id: cluster, name: 'Sample valley', batchWeekday: 4, active: true }];
    await service().extend();
    expect(await statuses(cluster)).toEqual(before);
    // Thursday 8 July is in the week of the last Tuesday: no week gets two departures.
    clock = daysLater(7);
    await service().extend();
    expect((await statuses(cluster)).at(-1)).toEqual(['2027-07-06', 'planned']);
    clock = daysLater(14);
    await service().extend();
    expect((await statuses(cluster)).at(-1)).toEqual(['2027-07-15', 'planned']);
  });

  it('makes no slot for a cluster that is not active', async () => {
    const cluster = tuesdays(false);
    await service().extend();
    expect(await statuses(cluster)).toEqual([]);
  });

  it('is made once when two runs meet', async () => {
    const cluster = tuesdays();
    await Promise.all([service().extend(), service().extend()]);
    expect(await statuses(cluster)).toHaveLength(26);
  });
});

describe('closures (2.01, DM-08 §03, D-27)', () => {
  it('takes away the planned departures inside the window, the reopening day kept, and says so', async () => {
    const cluster = tuesdays();
    await service().extend();
    const input = closureOf(cluster, '2027-01-12', '2027-01-26');
    const saved = await service().recordClosure(coordinator, input);
    expect(asked.at(-1)).toMatchObject({
      permission: 'batch.calendar.edit',
      scope: { cluster },
    });
    expect(saved).toMatchObject({ ...input, recordedBy: coordinator.actor });
    expect((await service().calendar(coordinator, cluster)).departures.slice(0, 3)).toMatchObject([
      { date: '2027-01-12', status: 'suppressed', reasonCode: CODE },
      { date: '2027-01-19', status: 'suppressed', reasonCode: CODE },
      { date: '2027-01-26', status: 'planned', reasonCode: null },
    ]);
    // Sent again, it is the same closure; other days under its ID are not.
    expect(await service().recordClosure(coordinator, input)).toEqual(saved);
    await expect(
      service().recordClosure(coordinator, { ...input, closedTo: '2027-02-02' }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CONFLICT' });
    expect(await audits(input.closure)).toMatchObject([
      { action: 'recorded', permission_used: 'batch.calendar.edit' },
    ]);
    // A batch cannot leave on it (the schema's own guard).
    const [slot] = await sql(
      `SELECT batch_departure_id AS id FROM app.batch_departure
        WHERE cluster_id = $1 AND departure_date = '2027-01-12'`,
      [cluster],
    );
    await expect(
      sql(
        `INSERT INTO app.batch (batch_id, batch_ref, cluster_id, batch_departure_id, transport_mode,
           carrier_note) VALUES ($1, $2, $3, $4, 'bus_parcel', 'sample')`,
        [newUuidV7(), toDisplayId('batch', newId('batch')), cluster, slot?.['id']],
      ),
    ).rejects.toThrow('KLK.CLUSTER_CLOSED');
  });

  it('suppresses the slots the calendar makes later inside a closure already entered', async () => {
    const cluster = tuesdays();
    await service().recordClosure(coordinator, closureOf(cluster, '2027-01-12', '2027-01-20'));
    await service().extend();
    expect((await statuses(cluster)).slice(0, 3)).toEqual([
      ['2027-01-12', 'suppressed'],
      ['2027-01-19', 'suppressed'],
      ['2027-01-26', 'planned'],
    ]);
  });

  it('leaves a departure a batch already uses as it is', async () => {
    const cluster = tuesdays();
    await service().extend();
    await sql(
      `UPDATE app.batch_departure SET status = 'used'
        WHERE cluster_id = $1 AND departure_date = '2027-01-12'`,
      [cluster],
    );
    const input = closureOf(cluster, '2027-01-10', '2027-01-21');
    await service().recordClosure(coordinator, input);
    expect((await statuses(cluster)).slice(0, 2)).toEqual([
      ['2027-01-12', 'used'],
      ['2027-01-19', 'suppressed'],
    ]);
    await service().removeClosure(coordinator, input.closure);
    expect((await statuses(cluster)).slice(0, 2)).toEqual([
      ['2027-01-12', 'used'],
      ['2027-01-19', 'planned'],
    ]);
  });

  it('refuses two answers for one day, and lets one closure end where the next begins', async () => {
    const cluster = tuesdays();
    await service().recordClosure(coordinator, closureOf(cluster, '2027-01-04', '2027-02-15'));
    await expect(
      service().recordClosure(coordinator, closureOf(cluster, '2027-02-14', '2027-02-20')),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CLOSURE_OVERLAPS' });
    await service().recordClosure(coordinator, closureOf(cluster, '2027-02-15', '2027-02-20'));
    expect((await service().calendar(coordinator, cluster)).closures).toHaveLength(2);
  });

  it('brings departures back or takes them away as a closure is narrowed, widened or removed', async () => {
    const cluster = tuesdays();
    await service().extend();
    const input = closureOf(cluster, '2027-01-12', '2027-01-26');
    await service().recordClosure(coordinator, input);
    const change = (closedFrom: string, closedTo: string) =>
      service().changeClosure(coordinator, { closure: input.closure, closedFrom, closedTo });
    expect(await change('2027-01-18', '2027-02-03')).toMatchObject({
      closedFrom: '2027-01-18',
      closedTo: '2027-02-03',
    });
    expect((await statuses(cluster)).slice(0, 5)).toEqual([
      ['2027-01-12', 'planned'],
      ['2027-01-19', 'suppressed'],
      ['2027-01-26', 'suppressed'],
      ['2027-02-02', 'suppressed'],
      ['2027-02-09', 'planned'],
    ]);
    await service().recordClosure(coordinator, closureOf(cluster, '2027-03-01', '2027-03-08'));
    await expect(change('2027-01-18', '2027-03-02')).rejects.toMatchObject({
      code: 'LOGISTICS.CLOSURE_OVERLAPS',
    });
    await service().removeClosure(coordinator, input.closure);
    expect((await statuses(cluster)).slice(0, 4).map(([, status]) => status)).toEqual([
      'planned',
      'planned',
      'planned',
      'planned',
    ]);
    await expect(service().removeClosure(coordinator, input.closure)).rejects.toMatchObject({
      code: 'LOGISTICS.UNKNOWN_CLOSURE',
    });
    expect((await audits(input.closure)).map(({ action }) => action)).toEqual([
      'recorded',
      'changed',
      'removed',
    ]);
  });

  it('keeps the calendar as it stood: a departure already missed stays missed, with its reason', async () => {
    const cluster = tuesdays();
    await service().extend();
    const input = closureOf(cluster, '2027-01-12', '2027-01-26');
    await service().recordClosure(coordinator, input);
    // Thursday 14 January: Tuesday 12 was not run.
    clock = daysLater(8);
    for (const attempt of [
      () => service().removeClosure(coordinator, input.closure),
      () =>
        service().changeClosure(coordinator, {
          closure: input.closure,
          closedFrom: '2027-01-13',
          closedTo: '2027-01-26',
        }),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'LOGISTICS.CLOSURE_IN_HISTORY' });
    }
    // It can still end early: what is to come is planned again.
    await service().changeClosure(coordinator, {
      closure: input.closure,
      closedFrom: '2027-01-12',
      closedTo: '2027-01-14',
    });
    expect(
      (
        await sql(
          `SELECT departure_date::text AS day, status FROM app.batch_departure
            WHERE cluster_id = $1 ORDER BY departure_date LIMIT 2`,
          [cluster],
        )
      ).map(({ day, status }) => [day, status]),
    ).toEqual([
      ['2027-01-12', 'suppressed'],
      ['2027-01-19', 'planned'],
    ]);
    // A closure entered late never rewrites a departure that has gone.
    const other = tuesdays();
    clock = START;
    await service().extend();
    clock = daysLater(8);
    await service().recordClosure(coordinator, closureOf(other, '2027-01-11', '2027-01-20'));
    expect(
      (
        await sql(
          `SELECT status FROM app.batch_departure WHERE cluster_id = $1 ORDER BY departure_date LIMIT 2`,
          [other],
        )
      ).map(({ status }) => status),
    ).toEqual(['planned', 'suppressed']);
  });

  it('refuses what is not a closure, and a cluster nobody has', async () => {
    const cluster = tuesdays();
    const good = closureOf(cluster, '2027-01-12', '2027-01-26');
    for (const wrong of [
      { ...good, closedTo: '2027-01-12' },
      { ...good, closedFrom: '2027-02-30' },
      { ...good, closedFrom: '12 Jan 2027' },
      { ...good, note: ' ' },
      { ...good, closure: 'not-an-id' },
    ]) {
      await expect(service().recordClosure(coordinator, wrong)).rejects.toMatchObject({
        code: 'LOGISTICS.BAD_CLOSURE',
      });
    }
    await expect(
      service().recordClosure(coordinator, { ...good, clusterId: newUuidV7() }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.UNKNOWN_CLUSTER' });
    expect((await service().calendar(coordinator, cluster)).closures).toEqual([]);
  });
});

describe('who may (2.01; decision 0072)', () => {
  it('asks batch.view to see and batch.calendar.edit to change, in the cluster', async () => {
    const cluster = tuesdays();
    const input = closureOf(cluster, '2027-01-12', '2027-01-26');
    await service().recordClosure(coordinator, input);
    asked = [];
    await service().calendar(coordinator, cluster);
    expect(asked).toMatchObject([{ permission: 'batch.view', scope: { cluster } }]);
    denied = 'batch.calendar.edit';
    for (const attempt of [
      () => service().recordClosure(coordinator, closureOf(cluster, '2027-03-01', '2027-03-08')),
      () => service().changeClosure(coordinator, input),
      () => service().removeClosure(coordinator, input.closure),
    ]) {
      await expect(attempt()).rejects.toBeInstanceOf(NotPermitted);
    }
    denied = 'batch.view';
    await expect(service().calendar(coordinator, cluster)).rejects.toBeInstanceOf(NotPermitted);
    await expect(service().couriers(coordinator)).rejects.toBeInstanceOf(NotPermitted);
    expect(
      (await sql('SELECT 1 FROM app.cluster_closure WHERE cluster_id = $1', [cluster])).length,
    ).toBe(1);
  });

  it('gives a real account no synthetic code, and a test account no hand where real ones are', async () => {
    const cluster = tuesdays();
    const input = closureOf(cluster, '2027-01-12', '2027-01-26');
    expect(await service().closureCodes(real)).toEqual({ reasons: [], synthetic: false });
    expect(await service().closureCodes(coordinator)).toEqual({ reasons: [CODE], synthetic: true });
    await expect(service().recordClosure(real, input)).rejects.toMatchObject({
      code: 'LOGISTICS.CODE_UNKNOWN',
    });
    await service().recordClosure(coordinator, input);
    for (const attempt of [
      () =>
        service(true).recordClosure(coordinator, closureOf(cluster, '2027-03-01', '2027-03-08')),
      () => service(true).changeClosure(coordinator, input),
      () => service(true).removeClosure(coordinator, input.closure),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ code: 'LOGISTICS.TEST_ACCOUNT' });
    }
  });

  it('lists the carriers as the reference has them', async () => {
    await sql(
      `INSERT INTO app.courier (courier_id, courier_code, display_name, supports_ground)
       VALUES ($1, 'SAMPLE_B', 'Sample courier B', true), ($2, 'SAMPLE_A', 'Sample courier A', false)`,
      [newUuidV7(), newUuidV7()],
    );
    expect(await service().couriers(coordinator)).toEqual([
      { code: 'SAMPLE_A', name: 'Sample courier A', active: true, ground: false },
      { code: 'SAMPLE_B', name: 'Sample courier B', active: true, ground: true },
    ]);
  });
});
