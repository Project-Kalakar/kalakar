import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import { ContractRegistry, LOGISTICS_DESK, type ParcelOwner } from '@kalakar/contracts';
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
import { consignments } from '../../src/application/consignments.js';
import { courierWebhook } from '../../src/application/courier-webhook.js';
import { carrierScans, type CarrierScan } from '../../src/application/tracking.js';
import { LOGISTICS } from '../../src/index.js';
import { REPLAY_WINDOW_MS, sampleFeed } from '../../src/infrastructure/courier-feed.js';

// Parcels, their couriers' scans and the signed calls that bring them (tasks 2.03 to 2.05, DM-08
// §10, §11). The couriers, rate cards, statuses, places and codes are all invented (§B14).
const DATABASE = 'kalakar_logistics';
const SHIP = 'SHIP.SYNTHETIC_REASON';
const HOUR = 3_600_000;
const START = new Date();
const later = (ms: number) => new Date(START.getTime() + ms);
const packer: Caller = {
  actor: toDisplayId('user', newId('user')),
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
/** Not a test account. */
const real: Caller = { ...packer, actor: toDisplayId('user', newId('user')) };
let asked: AccessRequest[] = [];
let denied: Permission | undefined;
let database: TestPostgres | undefined;
let pool: Pool;

const access: AccessContract = {
  evaluate: (request) => {
    asked.push(request);
    const { caller, permission } = request;
    if (permission === denied) {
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
const desk = (production = false) =>
  consignments({
    pool,
    access: () => access,
    clusters: () => ({ clusters: () => Promise.resolve([]) }),
    pieces: () => {
      throw new Error('no piece is asked about here');
    },
    production,
    now: () => START,
  });
const sql = async (text: string, params: readonly unknown[] = []) =>
  (await database?.asSuperuser(DATABASE, text, params)) ?? [];

const couriers = new Map<string, string>();
async function courier(code: string, active = true): Promise<void> {
  const id = newUuidV7();
  couriers.set(code, id);
  await sql(
    `INSERT INTO app.courier (courier_id, courier_code, display_name, is_active, supports_ground)
     VALUES ($1, $2, $3, $4, true)`,
    [id, code, `Sample courier ${code}`, active],
  );
}
async function card(
  code: string,
  version: number,
  body: object,
  from: number,
  to: number | null,
  status = 'active',
): Promise<string> {
  const id = newUuidV7();
  await sql(
    `INSERT INTO app.rate_card_version (rule_version_id, rule_set, version_no, effective_from,
       effective_to, body, status, created_by, approved_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'user_sample_a', 'user_sample_b')`,
    [
      id,
      `logistics.rate_card.${code.toLowerCase()}`,
      version,
      later(from),
      to === null ? null : later(to),
      JSON.stringify(body),
      status,
    ],
  );
  return id;
}
/** A carrier's own words, and what they mean here. */
const WORDS: readonly (readonly [string, string, string])[] = [
  ['SAMPLE PICKED', 'picked_up', 'facility'],
  ['SAMPLE MOVING', 'in_transit', 'city'],
  ['SAMPLE NEAR', 'out_for_delivery', 'none'],
  ['SAMPLE MISSED', 'delivery_attempted', 'city'],
  ['SAMPLE DONE', 'delivered', 'city'],
  ['SAMPLE BACK', 'returned', 'facility'],
  ['SAMPLE GONE', 'lost', 'none'],
];

let awbs = 0;
const nextAwb = () => `SAMPLE-${String((awbs += 1)).padStart(6, '0')}`;
const buyers = (): ParcelOwner => ({
  kind: 'shipment',
  shipment: toDisplayId('shipment', newId('shipment')),
});
const label = (over: Partial<Parameters<ReturnType<typeof desk>['recordLabel']>[1]> = {}) => ({
  consignment: newUuidV7(),
  owner: buyers(),
  courier: 'SAMPLE_A',
  awb: nextAwb(),
  destinationPincode: '560001',
  checked: 'live_reconfirm' as const,
  dimensionsMm: { length: 300, width: 200, height: 150 },
  weightG: 1200,
  freightMinor: '8500',
  ...over,
});
const scan = (awb: string, status: string, ms: number, over: Partial<CarrierScan> = {}) => ({
  courier: 'SAMPLE_A',
  awb,
  status,
  occurredAt: later(ms),
  eventId: newUuidV7(),
  place: 'Sample city',
  ...over,
});
const context = { correlationId: packer.correlationId, isSynthetic: true };
const record = (...scans: readonly CarrierScan[]) => carrierScans(pool).record(scans, context);
const parcel = async (awb: string) => {
  const [found] = await desk().findParcel(packer, awb);
  if (found === undefined) throw new Error('Expected the parcel');
  return found;
};
const published = async (owner: string) =>
  (
    await sql(
      `SELECT envelope FROM app.outbox WHERE topic = 'kalakar.supply.batch.v1'
         AND aggregate_id = $1 ORDER BY outbox_id`,
      [owner],
    )
  ).map(
    ({ envelope }) =>
      envelope as { actor: string; occurred_at: string; payload: Record<string, unknown> },
  );
const refOf = (owner: ParcelOwner) => (owner.kind === 'shipment' ? owner.shipment : owner.order);
const micro = (at: Date) => at.toISOString().replace('Z', '000Z');

beforeAll(async () => {
  database = await startPostgres(['DM-08']);
  pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
  for (const code of ['SAMPLE_A', 'SAMPLE_B', 'SAMPLE_C', 'SAMPLE_D']) await courier(code);
  await courier('SAMPLE_OFF', false);
  // A draft nobody approved, a card that ended an hour ago, and the one in force, stored in that
  // order: the first row found is the wrong one.
  await card('SAMPLE_A', 3, { volumetric_divisor: 1000 }, -HOUR, null, 'draft');
  await card('SAMPLE_A', 1, { volumetric_divisor: 5000 }, -48 * HOUR, -HOUR, 'superseded');
  await card('SAMPLE_A', 2, { volumetric_divisor: 4500 }, -HOUR, null);
  await card('SAMPLE_B', 1, { volumetric_divisor: 5000 }, -HOUR, null);
  await card('SAMPLE_D', 1, { base_slab_g: 500 }, -HOUR, null);
  await card('SAMPLE_OFF', 1, { volumetric_divisor: 5000 }, -HOUR, null);
  for (const [words, means, granularity] of WORDS) {
    await sql(
      `INSERT INTO app.tracking_status_map (tracking_status_map_id, courier_id, carrier_status_raw,
         normalised_status, implied_granularity, is_terminal) VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        newUuidV7(),
        couriers.get('SAMPLE_A'),
        words,
        means,
        granularity,
        ['delivered', 'returned', 'lost'].includes(means),
      ],
    );
  }
}, 120_000);
afterAll(async () => {
  await pool.end();
  await database?.stop();
});
beforeEach(() => {
  asked = [];
  denied = undefined;
});

describe('a parcel and its label (2.03, DM-08 §08, §10)', () => {
  it('waits for a serviceability sync: an address nobody checked takes no label', async () => {
    await expect(desk().recordLabel(packer, label())).rejects.toMatchObject({
      code: 'LOGISTICS.NO_SERVICEABILITY',
    });
    // Every later test stands on these two syncs; the table can never be emptied again.
    for (const ms of [-30 * HOUR, -6 * HOUR]) {
      await sql(
        `INSERT INTO app.serviceability_sync (serviceability_sync_id, source_system, pincodes_seen,
           pincodes_changed, pincodes_withdrawn, couriers_covered, started_at, completed_at)
         VALUES ($1, 'sample', 10, 1, 0, 2, $2, $3)`,
        [newUuidV7(), later(ms - HOUR), later(ms)],
      );
    }
    expect(await desk().recordLabel(packer, label())).toMatchObject({ status: 'label_generated' });
  });

  it('is priced by volume when that is more, under the card in force, all pinned', async () => {
    const input = label();
    const made = await desk().recordLabel(packer, {
      ...input,
      awb: ` ${input.awb.toLowerCase()} `,
    });
    expect(asked.at(-1)).toMatchObject({ permission: 'hub.dispatch' });
    // 300 × 200 × 150 mm ÷ 4500 is 2,000 g: more than the 1,200 g it weighs.
    expect(made).toEqual({
      consignment: input.consignment,
      owner: input.owner,
      courier: 'SAMPLE_A',
      awb: input.awb,
      destinationPincode: '560001',
      status: 'label_generated',
      reasonCode: null,
      dimensionsMm: { length: 300, width: 200, height: 150 },
      actualWeightG: 1200,
      volumetricWeightG: 2000,
      chargeableWeightG: 2000,
      freightMinor: '8500',
      labelledAt: START,
      handedOverAt: null,
      timeline: [],
    });
    const [row] = await sql(
      `SELECT c.volumetric_divisor AS divisor, c.serviceability_check_mode AS mode,
              v.version_no AS card, s.completed_at AS synced
         FROM app.consignment c JOIN app.rate_card_version v ON v.rule_version_id = c.rate_card_version_id
         JOIN app.serviceability_sync s ON s.serviceability_sync_id = c.serviceability_checked_sync_id
        WHERE c.consignment_id = $1`,
      [input.consignment],
    );
    expect(row).toEqual({
      divisor: 4500,
      mode: 'live_reconfirm',
      card: 2,
      synced: later(-6 * HOUR),
    });
    expect(await desk().recordLabel(packer, input)).toEqual(made);
    await expect(desk().recordLabel(packer, { ...input, weightG: 1300 })).rejects.toMatchObject({
      code: 'LOGISTICS.CONFLICT',
    });
    expect((await published(refOf(input.owner))).map(({ payload }) => payload)).toEqual([
      {
        consignment_ref: input.consignment,
        courier_code: 'SAMPLE_A',
        awb: input.awb,
        corporate_delivery_ref: null,
        from_status: null,
        status: 'label_generated',
        reason_code: null,
        occurred_at: micro(START),
      },
    ]);
  });

  it('rounds a volume up, and weighs a crate too big for 32 bits', async () => {
    const odd = await desk().recordLabel(
      packer,
      label({ dimensionsMm: { length: 100, width: 100, height: 101 }, weightG: 10 }),
    );
    // 1,010,000 ÷ 4500 is 224.4…
    expect(odd).toMatchObject({ volumetricWeightG: 225, chargeableWeightG: 225 });
    const crate = await desk().recordLabel(
      packer,
      label({ dimensionsMm: { length: 1500, width: 1500, height: 1500 } }),
    );
    expect(crate.volumetricWeightG).toBe(750_000);
    const heavy = await desk().recordLabel(packer, label({ weightG: 9000 }));
    expect(heavy).toMatchObject({ volumetricWeightG: 2000, chargeableWeightG: 9000 });
  });

  it('is known by its courier and number together, and is the only parcel of its owner', async () => {
    const first = label();
    await desk().recordLabel(packer, first);
    await expect(desk().recordLabel(packer, label({ awb: first.awb }))).rejects.toMatchObject({
      code: 'LOGISTICS.AWB_TAKEN',
    });
    // Another courier may use the same number for another box.
    const twin = label({ awb: first.awb, courier: 'SAMPLE_B' });
    await desk().recordLabel(packer, twin);
    expect(
      (await desk().findParcel(packer, first.awb.toLowerCase())).map((p) => p.courier).sort(),
    ).toEqual(['SAMPLE_A', 'SAMPLE_B']);
    await expect(desk().recordLabel(packer, label({ owner: first.owner }))).rejects.toMatchObject({
      code: 'LOGISTICS.HAS_PARCEL',
    });

    const corporate: ParcelOwner = {
      kind: 'corporate',
      delivery: newUuidV7(),
      order: toDisplayId('corpord', newId('corpord')),
    };
    expect(await desk().recordLabel(packer, label({ owner: corporate }))).toMatchObject({
      owner: corporate,
    });
    expect(await published(refOf(corporate))).toMatchObject([
      { payload: { corporate_delivery_ref: corporate.delivery } },
    ]);
    await expect(desk().recordLabel(packer, label({ owner: corporate }))).rejects.toMatchObject({
      code: 'LOGISTICS.HAS_PARCEL',
    });
    expect(await desk().findParcel(packer, 'NOT A NUMBER!')).toEqual([]);
    const recent = await desk().recentParcels(packer);
    expect(recent.some(({ owner }) => refOf(owner) === refOf(corporate))).toBe(true);
    expect(recent.filter(({ awb }) => awb === first.awb)).toHaveLength(2);
  });

  it('refuses a courier, a card or an address it cannot stand on', async () => {
    for (const [over, code] of [
      [{ courier: 'SAMPLE_X' }, 'LOGISTICS.UNKNOWN_COURIER'],
      [{ courier: 'SAMPLE_OFF' }, 'LOGISTICS.UNKNOWN_COURIER'],
      [{ courier: 'SAMPLE_C' }, 'LOGISTICS.NO_RATE_CARD'],
      [{ courier: 'SAMPLE_D' }, 'LOGISTICS.BAD_RATE_CARD'],
      [{ checked: 'local_master' }, 'LOGISTICS.NOT_SERVICEABLE'],
      [{ destinationPincode: '012345' }, 'LOGISTICS.BAD_ENTRY'],
      [{ weightG: 0 }, 'LOGISTICS.BAD_ENTRY'],
      [{ freightMinor: '0' }, 'LOGISTICS.BAD_ENTRY'],
      [{ awb: 'x' }, 'LOGISTICS.BAD_ENTRY'],
      [{ owner: { kind: 'shipment', shipment: 'order_1' } }, 'LOGISTICS.BAD_ENTRY'],
    ] as const) {
      await expect(desk().recordLabel(packer, label(over))).rejects.toMatchObject({ code });
    }
    // Last night's master is enough once it holds the pincode, for this courier.
    for (const [code, works] of [
      ['SAMPLE_A', true],
      ['SAMPLE_B', false],
    ] as const) {
      await sql(
        `INSERT INTO app.pincode_serviceability (pincode_serviceability_id, pincode, courier_id,
           is_serviceable, is_oda, transit_days_min, transit_days_max, zone_code,
           sourced_from_sync_id, last_confirmed_at)
         SELECT $1, '560001', $2, $3, false, $4, $4, 'S', serviceability_sync_id, now()
           FROM app.serviceability_sync ORDER BY completed_at DESC LIMIT 1`,
        [newUuidV7(), couriers.get(code), works, works ? 2 : 0],
      );
    }
    expect(await desk().recordLabel(packer, label({ checked: 'local_master' }))).toMatchObject({
      status: 'label_generated',
    });
    await expect(
      desk().recordLabel(packer, label({ checked: 'local_master', courier: 'SAMPLE_B' })),
    ).rejects.toMatchObject({ code: 'LOGISTICS.NOT_SERVICEABLE' });
  });

  it('needs the hub’s permission, and a test account changes nothing where real ones are', async () => {
    const input = label();
    denied = 'hub.dispatch';
    await expect(desk().recordLabel(packer, input)).rejects.toBeInstanceOf(NotPermitted);
    denied = 'batch.view';
    await expect(desk().findParcel(packer, input.awb)).rejects.toBeInstanceOf(NotPermitted);
    await expect(desk().recentParcels(packer)).rejects.toBeInstanceOf(NotPermitted);
    denied = undefined;
    await expect(desk(true).recordLabel(packer, input)).rejects.toMatchObject({
      code: 'LOGISTICS.TEST_ACCOUNT',
    });
    expect(await desk().findParcel(packer, input.awb)).toEqual([]);
  });
});

describe('what its courier says of it (2.05, DM-08 §11)', () => {
  it('moves along as the scans say, with the carrier’s times and only the precision it has', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    expect(
      await record(
        scan(input.awb, 'SAMPLE PICKED', HOUR, { place: 'Sample facility' }),
        scan(input.awb, 'SAMPLE MOVING', 5 * HOUR),
        // This status knows no place, whatever the carrier sends with it.
        scan(input.awb, 'SAMPLE NEAR', 20 * HOUR, { place: '12.97,77.59' }),
        scan(input.awb, 'SAMPLE DONE', 22 * HOUR, { place: null }),
      ),
    ).toEqual(['recorded', 'recorded', 'recorded', 'recorded']);
    const done = await parcel(input.awb);
    expect(done).toMatchObject({ status: 'delivered', handedOverAt: later(HOUR) });
    expect(
      done.timeline.map(({ status, place, carrierStatus }) => [status, place, carrierStatus]),
    ).toEqual([
      ['delivered', null, 'SAMPLE DONE'],
      ['out_for_delivery', null, 'SAMPLE NEAR'],
      ['in_transit', 'Sample city', 'SAMPLE MOVING'],
      ['picked_up', 'Sample facility', 'SAMPLE PICKED'],
    ]);
    // Moving twice and arriving near are one status here: nothing is said twice.
    expect(
      (await published(refOf(input.owner))).map(({ payload, occurred_at: at, actor }) => [
        payload['from_status'],
        payload['status'],
        at,
        actor,
      ]),
    ).toEqual([
      [null, 'label_generated', expect.any(String), packer.actor],
      ['label_generated', 'handed_over', micro(later(HOUR)), 'system:logistics.courier_feed'],
      ['handed_over', 'in_transit', micro(later(5 * HOUR)), 'system:logistics.courier_feed'],
      ['in_transit', 'delivered', micro(later(22 * HOUR)), 'system:logistics.courier_feed'],
    ]);
    const audits = await sql(
      `SELECT envelope -> 'payload' ->> 'action' AS action,
              envelope -> 'payload' ->> 'permission_used' AS permission
         FROM app.outbox WHERE event_type = 'AuditRecorded'
          AND envelope -> 'payload' ->> 'entity_id' = $1 ORDER BY outbox_id`,
      [input.consignment],
    );
    expect(audits).toEqual([
      { action: 'labelled', permission: 'hub.dispatch' },
      ...Array.from({ length: 3 }, () => ({ action: 'status_changed', permission: 'batch.track' })),
    ]);
  });

  it('keeps each scan once, however often and however many at a time it is sent', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    const picked = scan(input.awb, 'SAMPLE PICKED', HOUR);
    const outcomes = await Promise.all([record(picked), record(picked)]);
    expect(outcomes.flat().sort()).toEqual(['duplicate', 'recorded']);
    expect(await record(picked, picked)).toEqual(['duplicate', 'duplicate']);
    expect((await parcel(input.awb)).timeline).toHaveLength(1);
  });

  it('keeps a late scan where it belongs, and never moves a parcel back', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    await record(scan(input.awb, 'SAMPLE DONE', 22 * HOUR));
    expect(
      await record(
        scan(input.awb, 'SAMPLE MOVING', 5 * HOUR),
        scan(input.awb, 'SAMPLE BACK', HOUR),
      ),
    ).toEqual(['recorded', 'recorded']);
    const held = await parcel(input.awb);
    expect(held.status).toBe('delivered');
    expect(held.timeline.map(({ status, outOfOrder }) => [status, outOfOrder])).toEqual([
      ['delivered', false],
      ['in_transit', true],
      ['returned', true],
    ]);
  });

  it('guesses at nothing it does not know', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    await record(scan(input.awb, 'SAMPLE PICKED', HOUR));
    expect(
      await record(
        scan(input.awb, 'SAMPLE NEW WORDS', 2 * HOUR),
        scan(nextAwb(), 'SAMPLE MOVING', 2 * HOUR),
        scan(input.awb, 'SAMPLE MOVING', 2 * HOUR, { courier: 'SAMPLE_B' }),
        scan(input.awb, 'SAMPLE MOVING', 3 * HOUR),
      ),
    ).toEqual(['unknown_status', 'unknown_parcel', 'unknown_parcel', 'recorded']);
    const held = await parcel(input.awb);
    expect(held.timeline.map(({ status }) => status)).toEqual(['in_transit', 'picked_up']);
  });

  it('takes a person and a reason to end as returned or lost; the courier’s word is kept', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    const end = (ending: 'returned' | 'lost', reasonCode = SHIP) =>
      desk().endConsignment(packer, { consignment: input.consignment, ending, reasonCode });
    await expect(end('lost')).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
    await record(scan(input.awb, 'SAMPLE PICKED', HOUR), scan(input.awb, 'SAMPLE GONE', 30 * HOUR));
    expect(await parcel(input.awb)).toMatchObject({ status: 'handed_over' });
    await expect(end('lost', 'SHIP.INVENTED')).rejects.toMatchObject({
      code: 'LOGISTICS.CODE_UNKNOWN',
    });
    await expect(
      desk().endConsignment(real, {
        consignment: input.consignment,
        ending: 'lost',
        reasonCode: SHIP,
      }),
    ).rejects.toMatchObject({ code: 'LOGISTICS.CODE_UNKNOWN' });
    const lost = await end('lost');
    expect(lost).toMatchObject({ status: 'lost', reasonCode: SHIP, handedOverAt: later(HOUR) });
    expect(await end('lost')).toEqual(lost);
    await expect(end('returned')).rejects.toMatchObject({ code: 'LOGISTICS.WRONG_STATE' });
    expect((await published(refOf(input.owner))).at(-1)).toMatchObject({
      actor: packer.actor,
      payload: { from_status: 'handed_over', status: 'lost', reason_code: SHIP },
    });
    // Found after all: the scan is kept, and the end stands until a person says otherwise.
    expect(await record(scan(input.awb, 'SAMPLE DONE', 60 * HOUR))).toEqual(['recorded']);
    expect(await parcel(input.awb)).toMatchObject({ status: 'lost' });
  });
});

describe('a courier’s signed call (2.04, plan §B7)', () => {
  const secret = 'synthetic-courier-secret-for-tests-only';
  const alarms: [string, Readonly<Record<string, string | number>>][] = [];
  const webhook = () =>
    courierWebhook({
      feeds: [sampleFeed(secret)],
      scans: carrierScans(pool),
      synthetic: true,
      alarm: (event, fields) => alarms.push([event, fields]),
      now: () => START,
    });
  const wire = (one: CarrierScan) => ({
    courier: one.courier,
    awb: one.awb,
    status: one.status,
    occurred_at: one.occurredAt.toISOString(),
    event_id: one.eventId,
    place: one.place,
  });
  const body = (...scans: readonly CarrierScan[]) => JSON.stringify({ scans: scans.map(wire) });
  /** Signs `signed` and sends `sent`, as if at `at`. */
  const call = async (
    sent: string,
    over: {
      readonly signed?: string;
      readonly at?: Date;
      readonly key?: string;
      readonly signature?: string;
      readonly path?: string;
    } = {},
  ) => {
    const seconds = Math.floor((over.at ?? START).getTime() / 1000);
    const mac = createHmac('sha256', over.key ?? secret)
      .update(`${String(seconds)}.${over.signed ?? sent}`)
      .digest('hex');
    const signature = over.signature ?? `t=${String(seconds)},v1=${mac}`;
    return webhook().handle({
      method: 'POST',
      path: over.path ?? '/sample/scans',
      query: {},
      body: undefined,
      caller: null,
      correlationId: packer.correlationId,
      raw: {
        body: new TextEncoder().encode(sent),
        header: (name) => (name === 'x-sample-signature' ? signature : undefined),
      },
    });
  };

  it('is believed for the exact bytes it signed, and the same call again changes nothing', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    const sent = body(scan(input.awb, 'SAMPLE PICKED', HOUR));
    expect(await call(sent)).toEqual({ status: 200, body: { outcomes: ['recorded'] } });
    expect(await parcel(input.awb)).toMatchObject({ status: 'handed_over' });
    expect(await call(sent)).toEqual({ status: 200, body: { outcomes: ['duplicate'] } });
    expect((await parcel(input.awb)).timeline).toHaveLength(1);
  });

  it('refuses what nothing proves, and says only that', async () => {
    const input = label();
    await desk().recordLabel(packer, input);
    const sent = body(scan(input.awb, 'SAMPLE DONE', HOUR));
    const edge = REPLAY_WINDOW_MS + 1000;
    for (const over of [
      { signed: sent.replace('SAMPLE_A', 'SAMPLE_B') },
      { key: 'another-secret-altogether-of-some-length' },
      { signature: '' },
      { signature: `t=${String(Math.floor(START.getTime() / 1000))},v1=${'0'.repeat(64)}` },
      // Captured, and played again later; or a clock far ahead.
      { at: new Date(START.getTime() - edge) },
      { at: new Date(START.getTime() + edge) },
    ]) {
      expect(await call(sent, over)).toEqual({ status: 401 });
    }
    expect((await parcel(input.awb)).timeline).toEqual([]);
    expect(
      await call(sent, { at: new Date(START.getTime() - REPLAY_WINDOW_MS + 2000) }),
    ).toMatchObject({ status: 200 });
  });

  it('answers what it cannot read, what it does not know, and a provider nobody has', async () => {
    for (const sent of ['', 'not json', '{"scans":[]}', '{"scans":[{"awb":"1"}]}']) {
      expect(await call(sent)).toEqual({ status: 400 });
    }
    const input = label();
    await desk().recordLabel(packer, input);
    const known = scan(input.awb, 'SAMPLE PICKED', HOUR);
    alarms.length = 0;
    expect(
      await call(
        body(known, scan(nextAwb(), 'SAMPLE PICKED', HOUR), scan(input.awb, 'SAMPLE ODD', HOUR)),
      ),
    ).toEqual({
      status: 422,
      body: { outcomes: ['recorded', 'unknown_parcel', 'unknown_status'] },
    });
    expect(alarms).toEqual([
      [
        'courier.scans_not_understood',
        { provider: 'sample', unknown_parcels: 1, unknown_statuses: 1 },
      ],
    ]);
    expect(await call(body(known), { path: '/someone/scans' })).toEqual({ status: 404 });
    const { isPublic } = webhook();
    expect([
      isPublic('POST', '/sample/scans'),
      isPublic('GET', '/sample/scans'),
      isPublic('POST', '/sample/scans/all'),
    ]).toEqual([true, false, false]);
  });

  it('never runs on the sample courier in production, nor on a short secret', async () => {
    expect(() => sampleFeed('short')).toThrow('shorter than 32');
    const start = (env: Readonly<Record<string, string>>) => async () =>
      LOGISTICS.start({
        env: { KLK_PG_HOST: 'localhost', KLK_PG_TRUST: 'true', ...env },
        contracts: new ContractRegistry(),
        provide: () => undefined,
      });
    await expect(
      start({ KALAKAR_ENV: 'production', COURIER_SAMPLE_SECRET: secret })(),
    ).rejects.toThrow('development only');
    // Without one, development answers no courier at all.
    const running = await start({ KALAKAR_ENV: 'development' })();
    expect(
      await running.bffs?.[0]?.handle({
        method: 'POST',
        path: '/sample/scans',
        query: {},
        body: undefined,
        caller: null,
        correlationId: packer.correlationId,
        raw: { body: new Uint8Array(), header: () => undefined },
      }),
    ).toEqual({ status: 404 });
    await running.stop?.();
  });
});

describe('the module as the host loads it', () => {
  it('brings everything built so far: its desk, its consumer, its job and its door', async () => {
    if (database === undefined) throw new Error('Expected the database');
    const connection = database.connection(DATABASE, `${DATABASE}_app`);
    const contracts = new ContractRegistry();
    const running = await LOGISTICS.start({
      env: {
        KALAKAR_ENV: 'test',
        KLK_PG_HOST: connection.host,
        KLK_PG_PORT: String(connection.port),
        KLK_PG_TRUST: 'true',
      },
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    try {
      expect(running.consumers?.map(({ group }) => group)).toEqual(['logistics.piece_projection']);
      expect(running.jobs?.map(({ name }) => name)).toEqual(['logistics-calendar']);
      expect(running.bffs?.map(({ name }) => name)).toEqual(['courier']);
      await running.health?.[0]?.check();
      // Each part of the desk is there: the calendar, the batches, the reconciliation, the parcels.
      expect(Object.keys(contracts.resolve(LOGISTICS_DESK)).sort()).toEqual([
        'abandonBatch',
        'addLine',
        'batchCodes',
        'batchTimeline',
        'batches',
        'calendar',
        'changeClosure',
        'checkLine',
        'closeBatch',
        'closureCodes',
        'completeReconciliation',
        'confirmTransit',
        'couriers',
        'createBatch',
        'dispatchBatch',
        'endConsignment',
        'findParcel',
        'openBatch',
        'openDiscrepancies',
        'recentParcels',
        'recordArrival',
        'recordClosure',
        'recordFreight',
        'recordLabel',
        'recordUnexpected',
        'removeClosure',
        'removeFreight',
        'removeLine',
        'sealBatch',
        'settleDiscrepancy',
        'travelCandidates',
        'viewBatch',
      ]);
    } finally {
      await running.stop?.();
    }
  });
});
