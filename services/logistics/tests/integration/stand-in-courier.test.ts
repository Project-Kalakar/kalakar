import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { AccessContract } from '@kalakar/permissions';
import { createPool, type Pool } from '@kalakar/db';
import { ItemDispatched, ItemPacked, rfc3339, type Envelope } from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { consignments } from '../../src/application/consignments.js';
import { syncServiceability } from '../../src/application/serviceability.js';
import {
  STAND_IN_SCANS,
  standInAwb,
  standInCourier,
} from '../../src/application/stand-in-courier.js';
import { carrierScans } from '../../src/application/tracking.js';
import {
  seedStandInCourier,
  standInSource,
} from '../../src/infrastructure/serviceability-stand-in.js';

// The stand-in courier (decision 0099): development only, its rate card and transit days synthetic.
// Every piece, shipment and order here is invented (§B14).
const DATABASE = 'kalakar_logistics';
let database: TestPostgres;
let pool: Pool;
let alarms: string[] = [];
const parcels = new Map<string, { shipment: string; order: string; pincode: string }>();

const noAccess: AccessContract = {
  evaluate: () => Promise.reject(new Error('the stand-in never asks a person’s permission')),
};
const deps = () => ({
  pool,
  access: () => noAccess,
  clusters: () => ({ clusters: () => Promise.resolve([]) }),
  pieces: () => {
    throw new Error('not asked');
  },
  production: false,
});
const courier = () =>
  standInCourier({
    pool,
    orders: () => ({
      parcelOf: (piece) => {
        const found = parcels.get(piece);
        return Promise.resolve(found === undefined ? null : { ...found, isSynthetic: true });
      },
    }),
    labelAs: consignments(deps()).labelAs,
    scans: carrierScans(pool),
    alarm: (event) => {
      alarms.push(event);
    },
  });
const sql = (text: string, params: readonly unknown[] = []) =>
  database.asSuperuser(DATABASE, text, params);
const context = {
  actor: 'system:hub.recorder',
  correlationId: toDisplayId('req', newId('req')),
  isSynthetic: true,
};
const packed = (piece: string): Envelope => ({
  ...ItemPacked.create({
    aggregateId: piece,
    context,
    payload: {
      piece_ref: piece,
      hub_ref: newUuidV7(),
      order_ref: null,
      fragility_class: 'fragile',
      spec_version: 'packing.spec@1',
      gross_weight_g: 1_200,
      length_mm: 300,
      width_mm: 250,
      height_mm: 200,
      packed_at: rfc3339(new Date()),
    },
  }),
  recorded_at: rfc3339(new Date()),
});
const dispatched = (piece: string): Envelope => ({
  ...ItemDispatched.create({
    aggregateId: piece,
    context,
    payload: {
      piece_ref: piece,
      hub_ref: newUuidV7(),
      courier_code: null,
      awb: null,
      dispatched_at: rfc3339(new Date()),
    },
  }),
  recorded_at: rfc3339(new Date()),
});
const told = async (shipment: string) =>
  (
    await sql(
      `SELECT envelope FROM app.outbox WHERE event_type = 'ConsignmentStatusChanged'
         AND aggregate_id = $1 ORDER BY outbox_id`,
      [shipment],
    )
  ).map((row) => (row['envelope'] as { payload: { status: string } }).payload.status);
const env = () => {
  const { host, port } = database.connection(DATABASE, `${DATABASE}_migrator`);
  return {
    KALAKAR_ENV: 'test',
    KLK_PG_HOST: host,
    KLK_PG_PORT: port.toString(),
    KLK_PG_TRUST: 'true',
    LOGISTICS_SERVICEABILITY: 'stand-in',
  };
};

beforeAll(async () => {
  database = await startPostgres(['DM-08']);
  pool = createPool(database.connection(DATABASE, `${DATABASE}_app`));
  await seedStandInCourier(env(), false);
  await seedStandInCourier(env(), false);
  await syncServiceability(deps(), standInSource());
}, 120_000);

afterAll(async () => {
  await pool.end();
  await database.stop();
});

describe('the stand-in courier (decision 0099)', () => {
  it('is seeded once: its courier, one synthetic rate card, and its four words', async () => {
    expect(
      await sql(
        `SELECT count(*)::int AS n FROM app.rate_card_version WHERE rule_set = 'logistics.rate_card.standin'`,
      ),
    ).toEqual([{ n: 1 }]);
    const words = await sql(
      `SELECT m.carrier_status_raw AS raw, m.normalised_status AS status, m.is_terminal
         FROM app.tracking_status_map m JOIN app.courier k USING (courier_id)
        WHERE k.courier_code = 'STANDIN' ORDER BY m.carrier_status_raw`,
    );
    expect(words).toEqual([
      { raw: 'Delivered', status: 'delivered', is_terminal: true },
      { raw: 'In transit', status: 'in_transit', is_terminal: false },
      { raw: 'Out for delivery', status: 'out_for_delivery', is_terminal: false },
      { raw: 'Picked up', status: 'picked_up', is_terminal: false },
    ]);
    await expect(
      seedStandInCourier({ ...env(), LOGISTICS_SERVICEABILITY: 'stand-in' }, true),
    ).rejects.toThrow(/development only/);
  });

  it('books a sold piece’s parcel when it is packed, once, and carries it to its buyer', async () => {
    alarms = [];
    const piece = toDisplayId('piece', newId('piece'));
    const shipment = toDisplayId('shipment', newId('shipment'));
    parcels.set(piece, {
      shipment,
      order: toDisplayId('order', newId('order')),
      pincode: '560038',
    });
    const packing = packed(piece);
    await courier().parcels.handle(packing);
    await courier().parcels.handle(packing);
    const [parcel] = await sql(
      `SELECT c.awb, c.status, c.consignment_id, c.chargeable_weight_g, c.quoted_freight_minor::text AS freight
         FROM app.consignment c WHERE c.shipment_ref = $1`,
      [shipment],
    );
    expect(parcel).toMatchObject({
      awb: standInAwb(packing.event_id),
      status: 'label_generated',
      consignment_id: packing.event_id,
      chargeable_weight_g: 3_000,
      freight: '5000',
    });
    expect(await told(shipment)).toEqual(['label_generated']);
    // Not carried before the hub hands it over (AH25).
    await courier().advance();
    expect(await told(shipment)).toEqual(['label_generated']);
    await courier().parcels.handle(dispatched(piece));
    expect(await told(shipment)).toEqual(['label_generated', 'handed_over']);
    for (let i = 0; i < 3; i += 1) await courier().advance();
    expect(await told(shipment)).toEqual([
      'label_generated',
      'handed_over',
      'in_transit',
      'delivered',
    ]);
    const scans = await sql(
      `SELECT t.carrier_status_raw AS raw FROM app.tracking_event t
         JOIN app.consignment c USING (consignment_id) WHERE c.shipment_ref = $1
        ORDER BY t.occurred_at, t.recorded_at`,
      [shipment],
    );
    expect(scans.map((row) => row['raw'])).toEqual([
      STAND_IN_SCANS.pickedUp,
      STAND_IN_SCANS.inTransit,
      STAND_IN_SCANS.outForDelivery,
      STAND_IN_SCANS.delivered,
    ]);
    await courier().advance();
    expect(await told(shipment)).toHaveLength(4);
    expect(alarms).toEqual([]);
  });

  it('books nothing for a piece no paid order waits for, and tells a person of a pincode it cannot serve', async () => {
    alarms = [];
    const before = await sql('SELECT count(*)::int AS n FROM app.consignment');
    await courier().parcels.handle(packed(toDisplayId('piece', newId('piece'))));
    const piece = toDisplayId('piece', newId('piece'));
    parcels.set(piece, {
      shipment: toDisplayId('shipment', newId('shipment')),
      order: toDisplayId('order', newId('order')),
      pincode: '190001',
    });
    await courier().parcels.handle(packed(piece));
    expect(await sql('SELECT count(*)::int AS n FROM app.consignment')).toEqual(before);
    expect(alarms).toEqual(['logistics.stand_in_not_booked']);
  });

  it('writes a tracking number of the carrier’s form, the same every time', () => {
    const seed = newUuidV7();
    expect(standInAwb(seed)).toMatch(/^SI[0-9]{12}$/);
    expect(standInAwb(seed)).toBe(standInAwb(seed));
    expect(standInAwb(seed)).not.toBe(standInAwb(newUuidV7()));
  });
});
