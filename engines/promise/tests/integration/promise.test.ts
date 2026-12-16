import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type {
  DeliveryPromiseContract,
  NextDeparture,
  PieceLocation,
  PincodeServiceability,
  PromiseRequest,
  TravelPiece,
} from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import { fromDisplayId, newId, newUuidV7, toDisplayId, uuidV7Time, type Uuid } from '@kalakar/ids';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { DATABASE, deliveryPromise } from '../../src/application/promise.js';

// ENG-04 (task 3.21; DM-18 §09). promise.policy@1 is DM-18's seed. Every pincode's transit days,
// every departure and every piece are synthetic (decision 0090: no real master exists yet).
let server: TestPostgres;
let pool: Pool;
let engine: DeliveryPromiseContract;
// 10:30 in India on Wednesday 16 December 2026.
let clock = new Date('2026-12-16T05:00:00.000Z');

const SYNC = newUuidV7();
let master: PincodeServiceability | null;
const departures = new Map<string, NextDeparture>();
const asked: { cluster: string; onOrAfter: string }[] = [];
const pieces = new Map<string, TravelPiece>();

const cluster = () => newUuidV7();
const pieceOf = (
  stockPosture: TravelPiece['stockPosture'],
  location: PieceLocation,
  clusterId = cluster(),
): string => {
  const ref = toDisplayId('piece', newId('piece'));
  pieces.set(ref, {
    piece: ref,
    artisan: toDisplayId('artisan', newId('artisan')),
    craft: toDisplayId('craft', newId('craft')),
    clusterId,
    state: 'listed',
    location,
    stockPosture,
    weightG: 500,
    verificationRef: null,
    isSynthetic: true,
  });
  return ref;
};
const leaves = (clusterId: string, date: string): NextDeparture => {
  const departure = { departure: newUuidV7(), date };
  departures.set(clusterId, departure);
  return departure;
};
const req = () => toDisplayId('req', newId('req'));
const ask = (over: Partial<PromiseRequest> & Pick<PromiseRequest, 'pieces'>): PromiseRequest => ({
  pincode: '560001',
  context: { kind: 'checkout' },
  correlationId: req(),
  isSynthetic: true,
  ...over,
});
const sql = (text: string, params: readonly unknown[] = []) =>
  server.asSuperuser(DATABASE, text, params);
const codeOf = async (attempt: Promise<unknown>) =>
  (
    (await attempt.then(
      () => ({}),
      (e: unknown) => e,
    )) as { code?: string }
  ).code;
const count = async () =>
  Number((await sql(`SELECT count(*)::int AS n FROM app.promise_computation`))[0]?.['n']);

beforeAll(async () => {
  server = await startPostgres(['DM-18']);
  pool = createPool(server.connection(DATABASE, 'kalakar_eng_promise_app'));
  engine = deliveryPromise({
    pool,
    now: () => clock,
    inputs: () => ({
      nextDeparture(clusterId, onOrAfter) {
        asked.push({ cluster: clusterId, onOrAfter });
        return Promise.resolve(departures.get(clusterId) ?? null);
      },
      serviceability: () => Promise.resolve(master),
    }),
    pieces: () => ({
      pieces: (refs) =>
        Promise.resolve(
          refs.flatMap((ref) => {
            const one = pieces.get(ref);
            return one === undefined ? [] : [one];
          }),
        ),
      inVillage: () => Promise.resolve([]),
    }),
  });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  clock = new Date(clock.getTime() + 61_000);
  master = {
    sync: SYNC,
    routes: [
      { courierId: newUuidV7(), serviceable: true, transitDaysMin: 3, transitDaysMax: 5 },
      { courierId: newUuidV7(), serviceable: true, transitDaysMin: 2, transitDaysMax: 4 },
    ],
  };
});

describe('a promise at checkout (DM-18 §09, decision 0092)', () => {
  it("quotes the village piece's date over a faster hub piece, and records both (M01)", async () => {
    const village = cluster();
    const slot = leaves(village, '2026-12-22');
    const slow = pieceOf('village_held', 'with_artisan', village);
    const fast = pieceOf('hub_held', 'at_hub');
    const answer = await engine.promise(ask({ pieces: [fast, slow] }));
    expect(answer).toMatchObject({
      outcome: 'promised',
      sync: SYNC,
      rule: 'promise.policy@1',
      dispatchBy: '2026-12-23',
      deliveryEarliest: '2026-12-25',
      deliveryLatest: '2026-12-28',
      slowestPiece: slow,
      confidenceBp: null,
      pieces: [
        { piece: fast, path: 'hub_held', departure: null, dispatchBy: '2026-12-18' },
        { piece: slow, path: 'village_held', departure: slot, dispatchBy: '2026-12-23' },
      ],
    });
    expect(asked.at(-1)).toEqual({ cluster: village, onOrAfter: '2026-12-16' });
    const [row] = await sql(
      `SELECT request_context, order_ref, destination_pincode, serviceability_sync_id, outcome,
              to_char(dispatch_by_date, 'YYYY-MM-DD') AS dispatch_by,
              to_char(delivery_earliest_date, 'YYYY-MM-DD') AS earliest,
              to_char(delivery_latest_date, 'YYYY-MM-DD') AS latest,
              slowest_piece_id, promise_confidence_bp, engine_rule_ref, computed_at, is_synthetic
         FROM app.promise_computation WHERE promise_computation_id = $1`,
      [answer.computation],
    );
    expect(row).toEqual({
      request_context: 'checkout',
      order_ref: null,
      destination_pincode: '560001',
      serviceability_sync_id: SYNC,
      outcome: 'promised',
      dispatch_by: '2026-12-23',
      earliest: '2026-12-25',
      latest: '2026-12-28',
      slowest_piece_id: fromDisplayId('piece', slow),
      promise_confidence_bp: null,
      engine_rule_ref: 'promise.policy@1',
      computed_at: uuidV7Time((answer.computation ?? '') as Uuid),
      is_synthetic: true,
    });
    expect((row?.['computed_at'] as Date).getTime()).toBe(clock.getTime());
    expect(
      await sql(
        `SELECT piece_id, stock_posture, departure_slot_id,
                to_char(piece_dispatch_by_date, 'YYYY-MM-DD') AS day
           FROM app.promise_computation_piece WHERE promise_computation_id = $1
          ORDER BY piece_dispatch_by_date`,
        [answer.computation],
      ),
    ).toEqual([
      {
        piece_id: fromDisplayId('piece', fast),
        stock_posture: 'hub_held',
        departure_slot_id: null,
        day: '2026-12-18',
      },
      {
        piece_id: fromDisplayId('piece', slow),
        stock_posture: 'village_held',
        departure_slot_id: slot.departure,
        day: '2026-12-23',
      },
    ]);
  });

  it('waits for a departure a closure pushed past the seven days', async () => {
    const village = cluster();
    leaves(village, '2027-01-12');
    const answer = await engine.promise(
      ask({ pieces: [pieceOf('village_held', 'with_artisan', village)] }),
    );
    expect(answer).toMatchObject({
      dispatchBy: '2027-01-12',
      deliveryEarliest: '2027-01-14',
      deliveryLatest: '2027-01-17',
    });
  });

  it('promises a village piece already at the hub on the hub path, asking no departure', async () => {
    const before = asked.length;
    const answer = await engine.promise(ask({ pieces: [pieceOf('village_held', 'at_hub')] }));
    expect(answer).toMatchObject({ dispatchBy: '2026-12-18', pieces: [{ path: 'hub_held' }] });
    expect(asked.length).toBe(before);
  });

  it('promises a made-to-order piece on its own path, naming no departure', async () => {
    const answer = await engine.promise(
      ask({ pieces: [pieceOf('made_to_order', 'with_artisan')] }),
    );
    expect(answer).toMatchObject({
      dispatchBy: '2027-01-06',
      pieces: [{ path: 'made_to_order', departure: null }],
    });
  });

  it('counts the day in India: after 18:30 UTC it is already tomorrow', async () => {
    clock = new Date('2026-12-16T18:45:00.000Z');
    const answer = await engine.promise(ask({ pieces: [pieceOf('hub_held', 'at_hub')] }));
    expect(answer).toMatchObject({ dispatchBy: '2026-12-19' });
    const village = cluster();
    leaves(village, '2026-12-29');
    await engine.promise(ask({ pieces: [pieceOf('village_held', 'with_artisan', village)] }));
    expect(asked.at(-1)?.onOrAfter).toBe('2026-12-17');
  });
});

describe('what is recorded, and what is not', () => {
  it('records no lookup from a product page', async () => {
    const before = await count();
    const answer = await engine.promise(
      ask({ pieces: [pieceOf('hub_held', 'at_hub')], context: { kind: 'lookup' } }),
    );
    expect(answer).toMatchObject({ outcome: 'promised', computation: null });
    expect(await count()).toBe(before);
  });

  it('records an unserviceable pincode with no pieces, at checkout only', async () => {
    master = {
      sync: SYNC,
      routes: [
        { courierId: newUuidV7(), serviceable: false, transitDaysMin: 0, transitDaysMax: 0 },
      ],
    };
    const piece = pieceOf('hub_held', 'at_hub');
    const looked = await engine.promise(ask({ pieces: [piece], context: { kind: 'lookup' } }));
    expect(looked).toEqual({
      outcome: 'unserviceable',
      computation: null,
      sync: SYNC,
      rule: 'promise.policy@1',
      ruleVersionId: '019fb970-b840-7000-8000-000000000001',
    });
    const answer = await engine.promise(ask({ pieces: [piece], pincode: '799999' }));
    expect(answer.outcome).toBe('unserviceable');
    expect(
      await sql(
        `SELECT outcome, dispatch_by_date, slowest_piece_id, destination_pincode
           FROM app.promise_computation WHERE promise_computation_id = $1`,
        [answer.computation],
      ),
    ).toEqual([
      {
        outcome: 'unserviceable',
        dispatch_by_date: null,
        slowest_piece_id: null,
        destination_pincode: '799999',
      },
    ]);
    expect(
      await sql(`SELECT 1 FROM app.promise_computation_piece WHERE promise_computation_id = $1`, [
        answer.computation,
      ]),
    ).toEqual([]);
  });

  it('records a revision against its order', async () => {
    const order = toDisplayId('order', newId('order'));
    const answer = await engine.promise(
      ask({ pieces: [pieceOf('hub_held', 'at_hub')], context: { kind: 'revision', order } }),
    );
    expect(
      await sql(
        `SELECT request_context, order_ref FROM app.promise_computation
          WHERE promise_computation_id = $1`,
        [answer.computation],
      ),
    ).toEqual([{ request_context: 'revision', order_ref: order }]);
  });

  it('keeps a real request apart from a test one', async () => {
    const answer = await engine.promise(
      ask({ pieces: [pieceOf('hub_held', 'at_hub')], isSynthetic: false }),
    );
    expect(
      await sql(
        `SELECT is_synthetic FROM app.promise_computation WHERE promise_computation_id = $1`,
        [answer.computation],
      ),
    ).toEqual([{ is_synthetic: false }]);
  });
});

describe('what cannot be promised, by name, with nothing recorded', () => {
  it.each<[string, () => PromiseRequest, string]>([
    ['no pieces', () => ask({ pieces: [] }), 'PROMISE.BAD_REQUEST'],
    [
      'a piece twice',
      () => {
        const piece = pieceOf('hub_held', 'at_hub');
        return ask({ pieces: [piece, piece] });
      },
      'PROMISE.BAD_REQUEST',
    ],
    [
      'a piece that is not a piece',
      () => ask({ pieces: ['listing_0' + 'A'.repeat(25)] }),
      'PROMISE.BAD_REQUEST',
    ],
    [
      'a revision without its order',
      () =>
        ask({
          pieces: [pieceOf('hub_held', 'at_hub')],
          context: { kind: 'revision', order: 'order_x' },
        }),
      'PROMISE.BAD_REQUEST',
    ],
    [
      'a request with no request ID',
      () => ask({ pieces: [pieceOf('hub_held', 'at_hub')], correlationId: 'x' }),
      'PROMISE.BAD_REQUEST',
    ],
    [
      'a pincode of five digits',
      () => ask({ pieces: [pieceOf('hub_held', 'at_hub')], pincode: '56001' }),
      'PROMISE.BAD_PINCODE',
    ],
    [
      'a pincode starting 0',
      () => ask({ pieces: [pieceOf('hub_held', 'at_hub')], pincode: '060001' }),
      'PROMISE.BAD_PINCODE',
    ],
    [
      'a piece nobody holds',
      () => ask({ pieces: [toDisplayId('piece', newId('piece'))] }),
      'PROMISE.UNKNOWN_PIECE',
    ],
    [
      'a piece with the courier',
      () => ask({ pieces: [pieceOf('hub_held', 'with_courier')] }),
      'PROMISE.NOT_PROMISABLE',
    ],
    [
      'a village piece whose cluster has no departure planned',
      () => ask({ pieces: [pieceOf('village_held', 'with_artisan')] }),
      'PROMISE.NO_DEPARTURE',
    ],
  ])('%s', async (_name, request, code) => {
    const before = await count();
    expect(await codeOf(engine.promise(request()))).toBe(code);
    expect(await count()).toBe(before);
  });

  it('promises nothing before any serviceability master was synced (decision 0090)', async () => {
    master = null;
    expect(await codeOf(engine.promise(ask({ pieces: [pieceOf('hub_held', 'at_hub')] })))).toBe(
      'PROMISE.NO_SYNC',
    );
  });
});

describe('the policy in force when it is computed', () => {
  it('quotes under a later version once it is in force, and names it', async () => {
    const v1 = '019fb970-b840-7000-8000-000000000001';
    const v2 = newUuidV7();
    const from = new Date('2027-02-01T00:00:00.000+05:30');
    await sql(`UPDATE app.rule_version SET effective_to = $1 WHERE rule_version_id = $2`, [
      from,
      v1,
    ]);
    await sql(
      `INSERT INTO app.rule_version
         (rule_version_id, rule_set, version_no, effective_from, body, status, created_by, approved_by)
       VALUES ($1, 'promise.policy', 2, $2, $3, 'active', $4, $5)`,
      [
        v2,
        from,
        JSON.stringify({
          // Synthetic hours, for this test only.
          path_hours: { hub_held: [24, 72], village_held: [168, 240], made_to_order: [240, 504] },
          hub_queue_threshold: null,
          confirmation_sla_days: null,
          low_confidence_bp: null,
          confidence_weights: null,
          sources: ['d-26'],
        }),
        toDisplayId('user', newId('user')),
        toDisplayId('user', newId('user')),
      ],
    );
    const piece = pieceOf('hub_held', 'at_hub');
    clock = new Date('2027-01-31T18:00:00.000Z');
    expect(await engine.promise(ask({ pieces: [piece] }))).toMatchObject({
      rule: 'promise.policy@1',
      dispatchBy: '2027-02-02',
    });
    clock = new Date('2027-01-31T18:31:00.000Z');
    const answer = await engine.promise(ask({ pieces: [piece] }));
    expect(answer).toMatchObject({
      rule: 'promise.policy@2',
      ruleVersionId: v2,
      dispatchBy: '2027-02-04',
    });
    expect(
      await sql(
        `SELECT engine_rule_ref, rule_version_id FROM app.promise_computation
          WHERE promise_computation_id = $1`,
        [answer.computation],
      ),
    ).toEqual([{ engine_rule_ref: 'promise.policy@2', rule_version_id: v2 }]);
  });
});
