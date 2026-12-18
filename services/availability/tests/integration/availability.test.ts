import { makerConfirmation } from '../../src/application/reliability.js';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { PaymentStatusAnswer, PieceTravelContract, TravelPiece } from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import {
  PieceListed,
  ReliabilityRecomputed,
  PieceLocationChanged,
  PieceReadyReported,
  PieceStateChanged,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import type { AvailabilityDeps } from '../../src/application/deps.js';
import { availabilityDesk } from '../../src/application/desk.js';
import { availabilityPayments } from '../../src/application/payments.js';
import { abandonmentSweep, holdSweep, stalenessSweep } from '../../src/application/sweeps.js';
import {
  seedConfidence,
  checkConfidence,
  refreshConfidence,
  reliabilityMirror,
  confidenceFor,
} from '../../src/application/confidence.js';
import { pieceMirror } from '../../src/events/mirror.js';

// SVC-08 (tasks 3.01 to 3.04, 3.06; DM-11). Every piece, maker, cart and order is invented (§B14);
// every instant is set by the test, never read from a clock.
const DATABASE = 'kalakar_availability';
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-16T06:00:00.000Z');
const MINUTE = 60_000;
const DAY = 86_400_000;
const travel = new Map<string, TravelPiece>();
const alarms: [string, Readonly<Record<string, string | number>>][] = [];

const ref = <P extends 'user' | 'req' | 'piece' | 'artisan' | 'craft' | 'order' | 'pay'>(p: P) =>
  toDisplayId(p, newId(p));
const staff = ref('user');
const pieces: PieceTravelContract = {
  pieces: (refs) => Promise.resolve(refs.flatMap((one) => travel.get(one) ?? [])),
  inVillage: () => Promise.resolve([]),
};
/** SVC-10's answer for each payment, as a test sets it (decision 0097). */
const gatewaySays = new Map<string, PaymentStatusAnswer>();
const deps = (over: Partial<AvailabilityDeps> = {}): AvailabilityDeps => ({
  pool,
  pieces: () => pieces,
  payments: () => ({
    status: (intent) => Promise.resolve(gatewaySays.get(intent) ?? { kind: 'unknown' }),
  }),
  production: false,
  alarm: (event, fields) => {
    alarms.push([event, fields]);
  },
  now: () => clock,
  ...over,
});
const desk = (over: Partial<AvailabilityDeps> = {}) => availabilityDesk(deps(over));
const envelope = (draft: EnvelopeDraft): Envelope => ({ ...draft, recorded_at: rfc3339(clock) });
const context = (synthetic = true) => ({
  actor: staff,
  correlationId: ref('req'),
  isSynthetic: synthetic,
});
const codeOf = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work;
  } catch (error) {
    return error instanceof Error && 'code' in error ? error.code : error;
  }
  return 'no refusal';
};
const sql = async (text: string, params: readonly unknown[] = []) =>
  server.asSuperuser(DATABASE, text, params);

/** A piece SVC-03 has listed, as the mirror learns of it. */
async function listed(over: Partial<TravelPiece> = {}, at = clock): Promise<string> {
  const piece = ref('piece');
  travel.set(piece, {
    piece,
    artisan: ref('artisan'),
    craft: ref('craft'),
    clusterId: newUuidV7(),
    state: 'listed',
    location: 'with_artisan',
    stockPosture: 'village_held',
    weightG: null,
    verificationRef: null,
    isSynthetic: true,
    ...over,
  });
  const event = envelope(
    PieceListed.create({
      aggregateId: piece,
      context: context(over.isSynthetic ?? true),
      occurredAt: at,
      payload: { piece_ref: piece, from_state: 'documented', craft_ref: ref('craft') },
    }),
  );
  await pieceMirror(deps()).handle(event);
  return piece;
}
const reserve = (piece: string, cart: string = newUuidV7(), isSynthetic = true) =>
  desk().reserve({ cart, piece, actor: staff, correlationId: ref('req'), isSynthetic });
const outboxOf = async (reservation: string) =>
  (
    await sql(
      `SELECT event_type, envelope FROM app.outbox WHERE aggregate_id = $1 ORDER BY outbox_id`,
      [reservation],
    )
  ).map((row) => [row['event_type'], (row['envelope'] as { payload: unknown }).payload]);
const candidate = async (piece: string) =>
  (await sql('SELECT * FROM app.reservation_candidate WHERE piece_ref = $1', [piece]))[0];

beforeAll(async () => {
  server = await startPostgres(['DM-11']);
  pool = createPool({ ...server.connection(DATABASE, 'kalakar_availability_app'), max: 4 });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

describe("the mirror of SVC-03's pieces (3.06)", () => {
  it('learns a listed piece, its maker, posture and place, and offers it', async () => {
    const piece = await listed({ stockPosture: 'hub_held', location: 'at_hub' });
    expect(await candidate(piece)).toMatchObject({
      piece_state: 'listed',
      stock_posture: 'hub_held',
      is_at_hub: true,
      last_confirmed_at: clock,
      is_synthetic: true,
      bound_reservation_id: null,
      availability_event_seq: '0',
    });
    expect(await desk().available([piece], { synthetic: true })).toEqual([piece]);
    expect(await desk().available([piece], { synthetic: false })).toEqual([]);
  });

  it("never records its own decisions coming back: reserved and sold are SVC-03's echoes", async () => {
    const piece = await listed();
    for (const to of ['reserved', 'sold'] as const) {
      await pieceMirror(deps()).handle(
        envelope(
          PieceStateChanged.create({
            aggregateId: piece,
            context: context(),
            payload: { piece_ref: piece, from_state: 'listed', to_state: to, reason_code: null },
          }),
        ),
      );
    }
    expect((await candidate(piece))?.['piece_state']).toBe('listed');
  });

  it('ignores a piece it never saw listed', async () => {
    const piece = ref('piece');
    await pieceMirror(deps()).handle(
      envelope(
        PieceLocationChanged.create({
          aggregateId: piece,
          context: context(),
          payload: {
            piece_ref: piece,
            from_location: 'with_artisan',
            to_location: 'in_transit_inbound',
          },
        }),
      ),
    );
    expect(await candidate(piece)).toBeUndefined();
  });
});

describe('a hold (3.01, 3.02)', () => {
  it('binds one piece to one cart for fifteen minutes, and tells SVC-03 with its first number', async () => {
    const piece = await listed();
    const cart = newUuidV7();
    const held = await reserve(piece, cart);
    expect(held).toMatchObject({
      state: 'held',
      origin: 'cart_hold',
      cart,
      pieces: [piece],
      holdExpiresAt: new Date(clock.getTime() + 15 * MINUTE),
      closeReason: null,
      isSynthetic: true,
    });
    expect(await candidate(piece)).toMatchObject({
      bound_reservation_state: 'held',
      availability_event_seq: '1',
    });
    expect(await outboxOf(held.reservation)).toEqual([
      [
        'PiecesReserved',
        {
          origin: 'cart_hold',
          holder_cart_id: cart,
          holder_corporate_order_ref: null,
          sibling_set_ref: null,
          hold_expires_at: rfc3339(new Date(clock.getTime() + 15 * MINUTE)),
          pieces: [{ piece_ref: piece, seq: 1 }],
        },
      ],
    ]);
    expect(await desk().available([piece], { synthetic: true })).toEqual([]);
    expect(await desk().reservation(held.reservation)).toEqual(held);
  });

  it('refuses a second cart a piece that is held', async () => {
    const piece = await listed();
    await reserve(piece);
    expect(await codeOf(reserve(piece))).toBe('AVAIL.NOT_AVAILABLE');
  });

  it('gives a piece to one of two carts that ask at once, and the other the truth', async () => {
    const piece = await listed();
    const both = await Promise.allSettled([reserve(piece), reserve(piece)]);
    expect(both.map((one) => one.status).toSorted()).toEqual(['fulfilled', 'rejected']);
    const refused: unknown[] = both.flatMap((one) =>
      one.status === 'rejected' ? [one.reason as unknown] : [],
    );
    expect(refused[0]).toMatchObject({
      code: 'AVAIL.NOT_AVAILABLE',
    });
    expect((await candidate(piece))?.['availability_event_seq']).toBe('1');
  });

  it.each([
    ['a piece it never saw', () => Promise.resolve(ref('piece')), 'AVAIL.UNKNOWN_PIECE'],
    [
      'a real piece for a test cart',
      async () => listed({ isSynthetic: false }),
      'AVAIL.UNKNOWN_PIECE',
    ],
  ])('refuses %s', async (_what, make, code) => {
    expect(await codeOf(reserve(await make()))).toBe(code);
  });

  it('refuses a piece SVC-03 has taken off sale', async () => {
    const piece = await listed();
    await pieceMirror(deps()).handle(
      envelope(
        PieceStateChanged.create({
          aggregateId: piece,
          context: context(),
          payload: {
            piece_ref: piece,
            from_state: 'listed',
            to_state: 'rejected',
            reason_code: 'PIECE.SAMPLE_REASON',
          },
        }),
      ),
    );
    expect(await codeOf(reserve(piece))).toBe('AVAIL.NOT_AVAILABLE');
  });
});

describe('paying: no timer (3.02)', () => {
  const paying = (reservation: string, cart: string) =>
    desk().beginPayment({
      reservation,
      cart,
      order: ref('order'),
      paymentIntent: ref('pay'),
      actor: staff,
      correlationId: ref('req'),
    });

  it('moves a hold to payment, before its time runs out, and the sweep never finds it', async () => {
    const piece = await listed();
    const cart = newUuidV7();
    const held = await reserve(piece, cart);
    clock = new Date(clock.getTime() + 14 * MINUTE);
    expect(await paying(held.reservation, cart)).toMatchObject({ state: 'payment_pending' });
    expect((await candidate(piece))?.['bound_reservation_state']).toBe('payment_pending');
    clock = new Date(clock.getTime() + 3 * 60 * MINUTE);
    alarms.length = 0;
    await holdSweep(deps());
    expect((await desk().reservation(held.reservation))?.state).toBe('payment_pending');
    // Not even tried: DM-11's machine would refuse it, and the sweep would raise an alarm.
    expect(alarms).toEqual([]);
  });

  it('refuses payment once the hold has run out, for another cart, or twice', async () => {
    const piece = await listed();
    const cart = newUuidV7();
    const held = await reserve(piece, cart);
    expect(await codeOf(paying(held.reservation, newUuidV7()))).toBe('AVAIL.NOT_THE_HOLDER');
    const other = await reserve(await listed(), cart);
    await paying(other.reservation, cart);
    expect(await codeOf(paying(other.reservation, cart))).toBe('AVAIL.NOT_HELD');
    clock = new Date(clock.getTime() + 15 * MINUTE);
    expect(await codeOf(paying(held.reservation, cart))).toBe('AVAIL.HOLD_EXPIRED');
    expect(await codeOf(paying(toDisplayId('resv', newId('resv')), cart))).toBe(
      'AVAIL.UNKNOWN_RESERVATION',
    );
  });
});

describe("the guest cart's merge at sign-in (D-20, DM-11 §09; decision 0093)", () => {
  const merge = (guestCart: string, intoCart: string) =>
    desk().mergeCarts({ guestCart, intoCart, actor: staff, correlationId: ref('req') });

  it('moves every live hold to the buyer’s cart in one statement, recording where it came from', async () => {
    const guest = newUuidV7();
    const buyer = newUuidV7();
    const [one, two] = [await listed(), await listed()];
    const first = await reserve(one, guest);
    const second = await reserve(two, guest);
    const before = await outboxOf(first.reservation);
    clock = new Date(clock.getTime() + 5 * MINUTE);
    const moved = await merge(guest, buyer);
    expect(moved.map(({ reservation }) => reservation).sort()).toEqual(
      [first.reservation, second.reservation].sort(),
    );
    expect(moved.every(({ cart, state }) => cart === buyer && state === 'held')).toBe(true);
    // The hold keeps its own fifteen minutes; nothing was released, so no event was written.
    expect(moved.find((r) => r.reservation === first.reservation)?.holdExpiresAt).toEqual(
      first.holdExpiresAt,
    );
    expect(await outboxOf(first.reservation)).toEqual(before);
    expect(
      await sql(
        `SELECT transferred_from_cart_id, transferred_at FROM app.reservation
          WHERE reservation_ref = $1`,
        [first.reservation],
      ),
    ).toEqual([{ transferred_from_cart_id: guest, transferred_at: clock }]);
    expect((await desk().heldFor(buyer)).map(({ reservation }) => reservation).sort()).toEqual(
      moved.map(({ reservation }) => reservation).sort(),
    );
    expect(await desk().heldFor(guest)).toEqual([]);
    // A second merge of the same guest cart moves nothing.
    expect(await merge(guest, buyer)).toEqual([]);
  });

  it('moves no hold that has run out, nor one with a payment in flight', async () => {
    const guest = newUuidV7();
    const lapsed = await reserve(await listed(), guest);
    clock = new Date(clock.getTime() + 10 * MINUTE);
    const paying = await reserve(await listed(), guest);
    await desk().beginPayment({
      reservation: paying.reservation,
      cart: guest,
      order: ref('order'),
      paymentIntent: ref('pay'),
      actor: staff,
      correlationId: ref('req'),
    });
    const live = await reserve(await listed(), guest);
    clock = new Date(clock.getTime() + 6 * MINUTE);
    const moved = await merge(guest, newUuidV7());
    expect(moved.map(({ reservation }) => reservation)).toEqual([live.reservation]);
    expect((await desk().reservation(lapsed.reservation))?.cart).toBe(guest);
    expect((await desk().heldFor(guest)).map(({ reservation }) => reservation)).toEqual([
      paying.reservation,
    ]);
  });

  it('refuses a merge into itself, or of carts that are not carts', async () => {
    const cart = newUuidV7();
    expect(await codeOf(merge(cart, cart))).toBe('AVAIL.BAD_ENTRY');
    expect(await codeOf(merge('not-a-cart', cart))).toBe('AVAIL.BAD_ENTRY');
    expect(await desk().heldFor('not-a-cart')).toEqual([]);
  });
});

describe('ending a hold (3.02)', () => {
  it('expires a hold at its fifteenth minute and frees the piece, with its next number', async () => {
    const piece = await listed();
    const held = await reserve(piece);
    clock = new Date(clock.getTime() + 15 * MINUTE - 1);
    await holdSweep(deps());
    expect((await desk().reservation(held.reservation))?.state).toBe('held');
    clock = new Date(clock.getTime() + 1);
    await holdSweep(deps());
    expect(await desk().reservation(held.reservation)).toMatchObject({
      state: 'expired',
      closeReason: 'RESV.HOLD_TTL',
    });
    expect(await candidate(piece)).toMatchObject({
      bound_reservation_id: null,
      availability_event_seq: '2',
    });
    expect((await outboxOf(held.reservation)).at(-1)).toEqual([
      'ReservationExpired',
      { reason_code: 'RESV.HOLD_TTL', pieces: [{ piece_ref: piece, seq: 2 }] },
    ]);
    expect(await desk().available([piece], { synthetic: true })).toEqual([piece]);
  });

  it('releases a hold the buyer took out of the cart, and only for that cart', async () => {
    const piece = await listed();
    const cart = newUuidV7();
    const held = await reserve(piece, cart);
    const release = (from: string) =>
      desk().releaseFromCart({
        reservation: held.reservation,
        cart: from,
        actor: staff,
        correlationId: ref('req'),
      });
    expect(await codeOf(release(newUuidV7()))).toBe('AVAIL.NOT_THE_HOLDER');
    expect(await release(cart)).toMatchObject({
      state: 'released',
      closeReason: 'RESV.CART_REMOVED',
    });
    expect((await outboxOf(held.reservation)).at(-1)).toEqual([
      'ReservationReleased',
      {
        reason_code: 'RESV.CART_REMOVED',
        closed_from: 'held',
        payment_failure_class: null,
        pieces: [{ piece_ref: piece, seq: 2 }],
      },
    ]);
    expect(await codeOf(release(cart))).toBe('AVAIL.NOT_HELD');
  });

  it('releases a hold when SVC-03 takes its piece off sale', async () => {
    const piece = await listed();
    const held = await reserve(piece);
    await pieceMirror(deps()).handle(
      envelope(
        PieceStateChanged.create({
          aggregateId: piece,
          context: context(),
          payload: {
            piece_ref: piece,
            from_state: 'listed',
            to_state: 'rejected',
            reason_code: 'PIECE.SAMPLE_REASON',
          },
        }),
      ),
    );
    expect(await desk().reservation(held.reservation)).toMatchObject({
      state: 'released',
      closeReason: 'RESV.PIECE_WITHDRAWN',
    });
    expect(await candidate(piece)).toMatchObject({
      piece_state: 'rejected',
      bound_reservation_id: null,
    });
  });

  it('moves every expired hold alone, so one refusal stops no other', async () => {
    const first = await reserve(await listed());
    const second = await reserve(await listed());
    await sql(`ALTER TABLE app.reservation_candidate DISABLE TRIGGER reservation_candidate_guard`);
    try {
      // A piece whose number cannot step: the guard is off, so the candidate's seq CHECK refuses.
      await sql(
        `UPDATE app.reservation_candidate SET availability_event_seq = 9223372036854775807
          WHERE bound_reservation_id = (SELECT reservation_id FROM app.reservation
                                         WHERE reservation_ref = $1)`,
        [first.reservation],
      );
    } finally {
      await sql(
        `ALTER TABLE app.reservation_candidate ENABLE ALWAYS TRIGGER reservation_candidate_guard`,
      );
    }
    clock = new Date(clock.getTime() + 16 * MINUTE);
    alarms.length = 0;
    await holdSweep(deps());
    expect((await desk().reservation(second.reservation))?.state).toBe('expired');
    expect((await desk().reservation(first.reservation))?.state).toBe('held');
    expect(alarms).toContainEqual(['availability.hold_not_expired', expect.anything()]);
  });
});

describe('the sixty days (3.04)', () => {
  it('lapses a village piece unconfirmed for sixty days, releases its hold, and tells the shop', async () => {
    const piece = await listed({}, new Date(clock.getTime() - 60 * DAY));
    const hub = await listed(
      { stockPosture: 'hub_held', location: 'at_hub' },
      new Date(clock.getTime() - 90 * DAY),
    );
    const held = await reserve(piece);
    await stalenessSweep(deps());
    expect(await candidate(piece)).toMatchObject({
      is_lapsed: true,
      lapsed_window_days: 60,
      lapsed_rule_version_id: '01920000-0000-7000-8000-000000000001',
      bound_reservation_id: null,
    });
    expect((await candidate(hub))?.['is_lapsed']).toBe(false);
    expect(await desk().reservation(held.reservation)).toMatchObject({
      state: 'released',
      closeReason: 'RESV.PIECE_LAPSED',
    });
    const told = await sql(
      `SELECT envelope FROM app.outbox WHERE event_type = 'ConfidenceChanged' AND aggregate_id = $1`,
      [piece],
    );
    expect(told.map((row) => (row['envelope'] as { payload: unknown }).payload)).toEqual([
      {
        confidence_bp: null,
        confidence_rule_version_id: null,
        is_lapsed: true,
        lapsed_rule_version_id: '01920000-0000-7000-8000-000000000001',
      },
    ]);
    expect(await codeOf(reserve(piece))).toBe('AVAIL.NOT_AVAILABLE');
  });

  it('keeps a piece confirmed fifty-nine days ago', async () => {
    const piece = await listed({}, new Date(clock.getTime() - 59 * DAY));
    await stalenessSweep(deps());
    expect((await candidate(piece))?.['is_lapsed']).toBe(false);
  });

  it('clears a lapse when the maker reports the piece ready, and records whom it counts for', async () => {
    const artisan = ref('artisan');
    const piece = await listed({ artisan }, new Date(clock.getTime() - 61 * DAY));
    await stalenessSweep(deps());
    const report = envelope(
      PieceReadyReported.create({
        aggregateId: piece,
        context: context(),
        occurredAt: clock,
        payload: {
          piece_ref: piece,
          artisan_ref: artisan,
          cluster_ref: newUuidV7(),
          report_seq: 1,
          ready: true,
          reason_code: null,
          clock_offset_ms: null,
        },
      }),
    );
    await pieceMirror(deps()).handle(report);
    expect(await candidate(piece)).toMatchObject({ is_lapsed: false, last_confirmed_at: clock });
    const [confirmation] = await sql(
      `SELECT actor, on_behalf_of, is_delegated, source_event_id
         FROM app.availability_confirmation WHERE source_event_id = $1`,
      [report.event_id],
    );
    const response = makerConfirmation(pool);
    expect(await response.read(piece, clock, clock)).toEqual({ artisan, confirmedAt: clock });
    expect(
      await response.read(piece, new Date(clock.getTime() + 1), new Date(clock.getTime() + 5)),
    ).toEqual({ artisan, confirmedAt: null });
    expect(
      await response.read(piece, new Date(clock.getTime() - 5), new Date(clock.getTime() - 1)),
    ).toEqual({ artisan, confirmedAt: null });
    expect(
      await response.read(await listed({ stockPosture: 'hub_held' }), clock, clock),
    ).toBeNull();
    expect(confirmation).toEqual({
      actor: staff,
      on_behalf_of: artisan,
      is_delegated: true,
      source_event_id: report.event_id,
    });
    expect(await desk().available([piece], { synthetic: true })).toEqual([piece]);
  });

  it('clears a lapse when the piece reaches the hub', async () => {
    const piece = await listed({}, new Date(clock.getTime() - 61 * DAY));
    await stalenessSweep(deps());
    await pieceMirror(deps()).handle(
      envelope(
        PieceLocationChanged.create({
          aggregateId: piece,
          context: context(),
          payload: { piece_ref: piece, from_location: 'in_transit_inbound', to_location: 'at_hub' },
        }),
      ),
    );
    expect(await candidate(piece)).toMatchObject({ is_at_hub: true, is_lapsed: false });
  });
});

describe('what fault batch Z found', () => {
  it('never offers a lapsed piece as free', async () => {
    const piece = await listed({}, new Date(clock.getTime() - 61 * DAY));
    expect(await desk().available([piece], { synthetic: true })).toEqual([piece]);
    await stalenessSweep(deps());
    expect(await desk().available([piece], { synthetic: true })).toEqual([]);
  });

  it('numbers a second hold on a piece after the first one ended', async () => {
    const piece = await listed();
    await reserve(piece);
    clock = new Date(clock.getTime() + 15 * MINUTE);
    await holdSweep(deps());
    const again = await reserve(piece);
    expect((await outboxOf(again.reservation))[0]).toEqual([
      'PiecesReserved',
      expect.objectContaining({ pieces: [{ piece_ref: piece, seq: 3 }] }),
    ]);
  });

  it('refuses a cart that is not a UUID', async () => {
    expect(await codeOf(reserve(await listed(), 'cart-1'))).toBe('AVAIL.BAD_ENTRY');
  });

  it('never lapses hub stock, even away from the hub, and raises nothing trying', async () => {
    const piece = await listed(
      { stockPosture: 'hub_held', location: 'with_courier' },
      new Date(clock.getTime() - 90 * DAY),
    );
    alarms.length = 0;
    await stalenessSweep(deps());
    expect((await candidate(piece))?.['is_lapsed']).toBe(false);
    expect(alarms).toEqual([]);
  });

  it('counts a "not ready" report as no confirmation', async () => {
    const artisan = ref('artisan');
    const piece = await listed({ artisan }, new Date(clock.getTime() - 61 * DAY));
    await stalenessSweep(deps());
    const report = envelope(
      PieceReadyReported.create({
        aggregateId: piece,
        context: context(),
        occurredAt: clock,
        payload: {
          piece_ref: piece,
          artisan_ref: artisan,
          cluster_ref: newUuidV7(),
          report_seq: 1,
          ready: false,
          reason_code: 'PIECE.SAMPLE_REASON',
          clock_offset_ms: null,
        },
      }),
    );
    await pieceMirror(deps()).handle(report);
    expect((await candidate(piece))?.['is_lapsed']).toBe(true);
    expect(
      await sql('SELECT 1 FROM app.availability_confirmation WHERE source_event_id = $1', [
        report.event_id,
      ]),
    ).toEqual([]);
  });
});

describe("a payment's reservations (DM-11 §07 to §09; 3.03; decision 0097)", () => {
  const payments = () => availabilityPayments(deps());
  const command = () => ({ actor: 'system:eng_order.saga_runner', correlationId: ref('req') });

  /** A piece held for a cart, its payment begun for an order. */
  async function paying(piece?: string) {
    const listedPiece = piece ?? (await listed());
    const cart = newUuidV7();
    const order = ref('order');
    const intent = ref('pay');
    const held = await reserve(listedPiece, cart);
    await desk().beginPayment({
      reservation: held.reservation,
      cart,
      order,
      paymentIntent: intent,
      actor: staff,
      correlationId: ref('req'),
    });
    return { piece: listedPiece, cart, order, intent, reservation: held.reservation };
  }

  it('confirms every reservation of a capture once, and tells SVC-03 and Order with the next number', async () => {
    const paid = await paying();
    const capture = newUuidV7();
    const confirmed = await payments().confirmPayment({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: capture,
      ...command(),
    });
    expect(confirmed.map((one) => one.state)).toEqual(['confirmed']);
    expect(await candidate(paid.piece)).toMatchObject({
      bound_reservation_state: 'confirmed',
      availability_event_seq: '2',
    });
    expect((await outboxOf(paid.reservation)).at(-1)).toEqual([
      'ReservationConfirmed',
      {
        origin: 'cart_hold',
        order_ref: paid.order,
        payment_intent_ref: paid.intent,
        capture_event_id: capture,
        rebind_of_ref: null,
        substitutes_ref: null,
        pieces: [{ piece_ref: paid.piece, seq: 2 }],
      },
    ]);
    await payments().confirmPayment({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: capture,
      ...command(),
    });
    expect(await outboxOf(paid.reservation)).toHaveLength(2);
    expect(
      await codeOf(
        payments().confirmPayment({
          paymentIntent: ref('pay'),
          order: paid.order,
          captureEventId: capture,
          ...command(),
        }),
      ),
    ).toBe('AVAIL.UNKNOWN_RESERVATION');
  });

  it("refuses to confirm a payment for another order's reservations", async () => {
    const paid = await paying();
    expect(
      await codeOf(
        payments().confirmPayment({
          paymentIntent: paid.intent,
          order: ref('order'),
          captureEventId: newUuidV7(),
          ...command(),
        }),
      ),
    ).toBe('AVAIL.NOT_THE_HOLDER');
    expect((await desk().reservation(paid.reservation))?.state).toBe('payment_pending');
  });

  it("releases a failed payment's pieces with the gateway's class, and only those still paying", async () => {
    const paid = await paying();
    const released = await payments().releasePayment({
      paymentIntent: paid.intent,
      failureClass: 'user_declined',
      ...command(),
    });
    expect(released.map((one) => [one.state, one.closeReason])).toEqual([
      ['released', 'RESV.PAYMENT_FAILED'],
    ]);
    expect((await outboxOf(paid.reservation)).at(-1)).toEqual([
      'ReservationReleased',
      {
        reason_code: 'RESV.PAYMENT_FAILED',
        closed_from: 'payment_pending',
        payment_failure_class: 'user_declined',
        pieces: [{ piece_ref: paid.piece, seq: 2 }],
      },
    ]);
    expect(await desk().available([paid.piece], { synthetic: true })).toEqual([paid.piece]);
    await payments().releasePayment({
      paymentIntent: paid.intent,
      failureClass: 'user_declined',
      ...command(),
    });
    expect(await outboxOf(paid.reservation)).toHaveLength(2);
  });

  it('re-binds a late capture when every piece is still free, born confirmed (F-16)', async () => {
    const paid = await paying();
    await payments().releasePayment({
      paymentIntent: paid.intent,
      failureClass: 'gateway_error',
      ...command(),
    });
    const capture = newUuidV7();
    const late = await payments().lateCapture({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: capture,
      ...command(),
    });
    expect(late.kind).toBe('rebound');
    if (late.kind !== 'rebound') return;
    const [rebound] = late.reservations;
    expect(rebound).toMatchObject({
      state: 'confirmed',
      origin: 'late_capture_rebind',
      cart: paid.cart,
      pieces: [paid.piece],
      holdExpiresAt: null,
    });
    expect(await candidate(paid.piece)).toMatchObject({
      bound_reservation_state: 'confirmed',
      availability_event_seq: '4',
    });
    expect(
      (await outboxOf(rebound?.reservation ?? '')).map(([type, payload]) => [type, payload]),
    ).toEqual([
      [
        'PiecesReserved',
        {
          origin: 'late_capture_rebind',
          holder_cart_id: paid.cart,
          holder_corporate_order_ref: null,
          sibling_set_ref: null,
          hold_expires_at: null,
          pieces: [{ piece_ref: paid.piece, seq: 3 }],
        },
      ],
      [
        'ReservationConfirmed',
        {
          origin: 'late_capture_rebind',
          order_ref: paid.order,
          payment_intent_ref: paid.intent,
          capture_event_id: capture,
          rebind_of_ref: paid.reservation,
          substitutes_ref: null,
          pieces: [{ piece_ref: paid.piece, seq: 4 }],
        },
      ],
    ]);
    // A second capture event for the same payment finds the recorded outcome (L10).
    const again = await payments().lateCapture({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: newUuidV7(),
      ...command(),
    });
    expect(again.kind === 'rebound' && again.reservations[0]?.reservation).toBe(
      rebound?.reservation,
    );
    expect(
      await sql('SELECT outcome FROM app.late_capture WHERE capture_event_id = $1', [capture]),
    ).toEqual([{ outcome: 'rebound' }]);
  });

  it('records a refund owed when a piece found another buyer, and binds nothing', async () => {
    const paid = await paying();
    await payments().releasePayment({
      paymentIntent: paid.intent,
      failureClass: 'user_declined',
      ...command(),
    });
    await reserve(paid.piece);
    const late = await payments().lateCapture({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: newUuidV7(),
      ...command(),
    });
    expect(late).toEqual({ kind: 'refund_required', takenPiece: paid.piece });
    expect(
      await sql(
        `SELECT outcome, rebound_reservation_id FROM app.late_capture lc
           JOIN app.reservation r ON r.reservation_id = lc.reservation_id
          WHERE r.reservation_ref = $1`,
        [paid.reservation],
      ),
    ).toEqual([{ outcome: 'refund_required', rebound_reservation_id: null }]);
    expect(
      (
        await payments().lateCapture({
          paymentIntent: paid.intent,
          order: paid.order,
          captureEventId: newUuidV7(),
          ...command(),
        })
      ).kind,
    ).toBe('refund_required');
  });

  it('calls a capture of a payment still paying no late capture', async () => {
    const paid = await paying();
    expect(
      await payments().lateCapture({
        paymentIntent: paid.intent,
        order: paid.order,
        captureEventId: newUuidV7(),
        ...command(),
      }),
    ).toEqual({ kind: 'not_released' });
  });

  it("releases a cancelled order's confirmed pieces (RESV.ORDER_CANCELLED), and nothing else", async () => {
    const paid = await paying();
    await payments().confirmPayment({
      paymentIntent: paid.intent,
      order: paid.order,
      captureEventId: newUuidV7(),
      ...command(),
    });
    const released = await payments().releaseOrder({ order: paid.order, ...command() });
    expect(released.map((one) => one.closeReason)).toEqual(['RESV.ORDER_CANCELLED']);
    expect(await desk().available([paid.piece], { synthetic: true })).toEqual([paid.piece]);
    expect((await outboxOf(paid.reservation)).at(-1)?.[1]).toMatchObject({
      reason_code: 'RESV.ORDER_CANCELLED',
      closed_from: 'confirmed',
      payment_failure_class: null,
    });
    expect(await payments().releaseOrder({ order: ref('order'), ...command() })).toEqual([]);
  });

  it('leaves a payment in flight alone when its order is cancelled (AG31)', async () => {
    const still = await paying();
    const released = await payments().releaseOrder({ order: still.order, ...command() });
    expect(released.map((one) => one.state)).toEqual(['payment_pending']);
    expect((await desk().reservation(still.reservation))?.state).toBe('payment_pending');
    expect(await desk().available([still.piece], { synthetic: true })).toEqual([]);
  });

  it('asks the gateway at two hours, releases only on its terminal answer, and never on a timeout', async () => {
    const declined = await paying();
    const pending = await paying();
    const unknown = await paying();
    const timedOut = await paying();
    gatewaySays.set(declined.intent, { kind: 'failed', failureClass: 'user_abandoned' });
    gatewaySays.set(pending.intent, { kind: 'pending' });
    gatewaySays.set(timedOut.intent, { kind: 'failed', failureClass: 'gateway_timeout' });
    clock = new Date(clock.getTime() + 119 * MINUTE);
    alarms.length = 0;
    await abandonmentSweep(deps());
    expect((await desk().reservation(declined.reservation))?.state).toBe('payment_pending');
    clock = new Date(clock.getTime() + MINUTE);
    await abandonmentSweep(deps());
    expect(await desk().reservation(declined.reservation)).toMatchObject({
      state: 'released',
      closeReason: 'RESV.PAYMENT_ABANDONED',
    });
    for (const still of [pending, unknown, timedOut]) {
      expect((await desk().reservation(still.reservation))?.state).toBe('payment_pending');
    }
    // Left alone by its answer, not by a refusal along the way (AG32).
    expect(alarms).toEqual([]);
    expect((await outboxOf(declined.reservation)).at(-1)?.[1]).toMatchObject({
      payment_failure_class: 'user_abandoned',
    });
  });

  it('refuses commands that are not commands', async () => {
    expect(
      await codeOf(
        payments().confirmPayment({
          paymentIntent: 'pay_nonsense',
          order: ref('order'),
          captureEventId: newUuidV7(),
          ...command(),
        }),
      ),
    ).toBe('AVAIL.BAD_ENTRY');
    expect(
      await codeOf(
        payments().lateCapture({
          paymentIntent: ref('pay'),
          order: ref('order'),
          captureEventId: 'not-a-uuid',
          ...command(),
        }),
      ),
    ).toBe('AVAIL.BAD_ENTRY');
    expect(
      await codeOf(
        payments().releaseOrder({
          order: ref('order'),
          actor: 'nobody',
          correlationId: ref('req'),
        }),
      ),
    ).toBe('AVAIL.BAD_ENTRY');
  });
});

describe('synthetic confidence (0106)', () => {
  const pin = '01920000-0000-7000-8000-000000000106';
  const read = (piece: string) => confidenceFor(deps(), piece, true);
  beforeAll(async () => {
    const owner = createPool(server.connection(DATABASE, 'kalakar_availability_migrator'));
    try {
      await expect(seedConfidence(owner, true)).rejects.toThrow('SYNTHETIC_RULE');
      await seedConfidence(owner, false);
      await seedConfidence(owner, false);
    } finally {
      await owner.end();
    }
  });
  it('refuses a sample database in production and excludes real stock and public reads', async () => {
    await expect(checkConfidence(deps({ production: true }))).rejects.toThrow('SYNTHETIC_RULE');
    await checkConfidence(deps());
    const real = await listed({ isSynthetic: false });
    expect((await candidate(real))?.['confidence_bp']).toBeNull();
    const piece = await listed();
    expect(await confidenceFor(deps(), piece, false)).toBeNull();
    expect(await confidenceFor(deps({ production: true }), piece, true)).toBeNull();
  });
  it('pins each change and distinguishes no evidence, poor history, and older news', async () => {
    const artisan = ref('artisan');
    const piece = await listed({ artisan });
    expect(await read(piece)).toBe('high');
    expect(await candidate(piece)).toMatchObject({
      confidence_bp: 7500,
      confidence_rule_version_id: pin,
      confidence_assessed_at: clock,
    });
    const metric = (score: number, count: number, time: Date) =>
      envelope(
        ReliabilityRecomputed.create({
          aggregateId: artisan,
          context: context(),
          occurredAt: time,
          payload: { score_bp: score, pieces_in_window: count },
        }),
      );
    const poor = metric(0, 2, clock);
    const consumer = reliabilityMirror(deps());
    await consumer.handle(poor);
    await consumer.handle(poor);
    await consumer.handle(metric(10000, 1, new Date(clock.getTime() - 1)));
    expect(await read(piece)).toBe('moderate');
    expect((await candidate(piece))?.['confidence_bp']).toBe(6000);
    const other = await listed({ artisan });
    expect(await read(other)).toBe('moderate');
    await consumer.handle(metric(0, 0, new Date(clock.getTime() + 1)));
    expect(await read(other)).toBe('high');
    expect(await outboxOf(piece)).toEqual(
      expect.arrayContaining(
        [7500, 6000].map((bp) => [
          'ConfidenceChanged',
          {
            confidence_bp: bp,
            confidence_rule_version_id: pin,
            is_lapsed: false,
            lapsed_rule_version_id: null,
          },
        ]),
      ),
    );
    expect(await outboxOf(piece)).toHaveLength(3);
  });
  it('refreshes age and sibling membership, leaves the lapse to the separate rule and reports recovery', async () => {
    const artisan = ref('artisan');
    const piece = await listed({ artisan }, new Date(clock.getTime() - 25 * DAY));
    expect((await candidate(piece))?.['confidence_bp']).toBe(5000);
    expect(await read(piece)).toBe('moderate');
    const set = newId('sibset');
    await sql(
      'INSERT INTO app.sibling_set_aggregate(sibling_set_id,sibling_set_ref,is_synthetic) VALUES ($1,$2,true)',
      [set, toDisplayId('sibset', set)],
    );
    await sql('UPDATE app.reservation_candidate SET sibling_set_id=$1 WHERE piece_ref=$2', [
      set,
      piece,
    ]);
    const future = deps({ now: () => new Date(clock.getTime() + 36 * DAY) });
    const broken = ref('piece');
    await sql(
      `INSERT INTO app.reservation_candidate (piece_id,piece_ref,artisan_id,stock_posture,
      piece_state,is_at_hub,last_confirmed_at,is_synthetic,availability_event_seq)
      VALUES ($1,$2,$3,'village_held','listed',false,$4,true,9223372036854775807)`,
      [newUuidV7(), broken, newUuidV7(), clock],
    );
    await refreshConfidence(future);
    expect(alarms).toContainEqual(['availability.confidence_not_refreshed', { piece: broken }]);
    expect((await candidate(piece))?.['confidence_bp']).toBe(2500);
    expect(await read(piece)).toBe('low');
    await stalenessSweep(future);
    expect(await read(piece)).toBe('lapsed');
    expect(await outboxOf(piece)).toContainEqual([
      'ConfidenceChanged',
      {
        confidence_bp: 2500,
        confidence_rule_version_id: pin,
        is_lapsed: true,
        lapsed_rule_version_id: '01920000-0000-7000-8000-000000000001',
      },
    ]);
    await pieceMirror(future).handle(
      envelope(
        PieceReadyReported.create({
          aggregateId: piece,
          context: context(),
          occurredAt: new Date(clock.getTime() + 36 * DAY),
          payload: {
            piece_ref: piece,
            artisan_ref: artisan,
            cluster_ref: newUuidV7(),
            report_seq: 1,
            ready: true,
            reason_code: null,
            clock_offset_ms: null,
          },
        }),
      ),
    );
    expect(await read(piece)).toBe('high');
    expect((await candidate(piece))?.['confidence_bp']).toBe(8500);
  }, 30000);
});
