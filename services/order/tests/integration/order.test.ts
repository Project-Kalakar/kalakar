import { paymentRecipient } from '../../src/application/payment-recipient.js';
import { orderRegister } from '../../src/application/order-register.js';
import { readNote } from '../../src/application/return-note.js';
import { originalDispatch } from '../../src/application/reliability.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type {
  AddressView,
  AvailabilityContract,
  DeliveryPromise,
  FeedListing,
  PaymentIntentView,
  PaymentIntentsContract,
  PublicPiece,
  ReservationView,
  ReturnQueue,
} from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import {
  ConsignmentStatusChanged,
  ItemDispatched,
  ItemPacked,
  PaymentCaptured,
  QCPassed,
  RefundCompleted,
  ReservationConfirmed,
  ReservationExpired,
  ReservationReleased,
  parseEnvelope,
  rfc3339,
  type Envelope,
} from '@kalakar/events';
import { fromDisplayId, newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import type { AccessContract, Caller } from '@kalakar/permissions';
import { Personal, type VaultClient } from '@kalakar/privacy';
import { startPostgres, type TestPostgres } from '@kalakar/testing';
import { orderContract } from '../../src/application/contract.js';
import { DATABASE, GUEST_ACTOR, type OrderDeps } from '../../src/application/deps.js';
import { orderCommands } from '../../src/application/payments.js';
import { decideReturn, receiveReturn, returnQueue } from '../../src/application/returns.js';
import { closeOrders, closureBuyer } from '../../src/application/shipments.js';
import { consignmentFacts, hubFacts } from '../../src/events/fulfilment.js';
import { confirmations, paymentFacts } from '../../src/events/payments.js';
import { reservationEnds } from '../../src/events/reservations.js';

// SVC-09 (DM-12; decision 0093). Every buyer, address, price, pincode and promise is invented
// (§B14). SVC-08, ENG-04, Catalogue, Piece, the vault and SVC-01 are played here; SVC-08's merge is
// tested in its own suite, and the services together in the journey.
let server: TestPostgres;
let pool: Pool;
let clock = new Date('2026-12-16T06:00:00.000Z');
const MINUTE = 60_000;
const HOLD = 15 * MINUTE;

// ---- the services Order asks, played --------------------------------------------------------
interface Hold {
  reservation: string;
  cart: string;
  piece: string;
  state: ReservationView['state'];
  expires: Date;
  actor: string;
  movedFrom: string | null;
}
const holds = new Map<string, Hold>();
const viewOf = (hold: Hold): ReservationView => ({
  reservation: hold.reservation,
  state: hold.state,
  origin: 'cart_hold',
  cart: hold.cart,
  pieces: [hold.piece],
  holdExpiresAt: hold.expires,
  closeReason: null,
  isSynthetic: true,
});
const live = (hold: Hold) =>
  (hold.state === 'held' && hold.expires > clock) || hold.state === 'payment_pending';
const coded = (code: string) => Object.assign(new Error(code), { code });
const availability: AvailabilityContract = {
  available: () => Promise.resolve([]),
  reserve({ cart, piece, actor }) {
    if ([...holds.values()].some((h) => h.piece === piece && live(h))) {
      return Promise.reject(coded('AVAIL.NOT_AVAILABLE'));
    }
    const hold: Hold = {
      reservation: toDisplayId('resv', newId('resv', clock)),
      cart,
      piece,
      state: 'held',
      expires: new Date(clock.getTime() + HOLD),
      actor,
      movedFrom: null,
    };
    holds.set(hold.reservation, hold);
    return Promise.resolve(viewOf(hold));
  },
  beginPayment({ reservation, cart }) {
    const hold = holds.get(reservation);
    if (hold === undefined) return Promise.reject(coded('AVAIL.UNKNOWN_RESERVATION'));
    if (hold.cart !== cart) return Promise.reject(coded('AVAIL.NOT_THE_HOLDER'));
    if (hold.state !== 'held') return Promise.reject(coded('AVAIL.NOT_HELD'));
    if (hold.expires <= clock) return Promise.reject(coded('AVAIL.HOLD_EXPIRED'));
    hold.state = 'payment_pending';
    return Promise.resolve(viewOf(hold));
  },
  releaseFromCart({ reservation, cart }) {
    const hold = holds.get(reservation);
    if (hold?.cart !== cart) return Promise.reject(coded('AVAIL.NOT_THE_HOLDER'));
    hold.state = 'released';
    return Promise.resolve(viewOf(hold));
  },
  reservation: (ref) => {
    const hold = holds.get(ref);
    return Promise.resolve(hold === undefined ? null : viewOf(hold));
  },
  heldFor: (cart) =>
    Promise.resolve([...holds.values()].filter((h) => h.cart === cart && live(h)).map(viewOf)),
  mergeCarts({ guestCart, intoCart }) {
    const moved = [...holds.values()].filter((h) => h.cart === guestCart && live(h));
    for (const hold of moved) {
      hold.movedFrom = guestCart;
      hold.cart = intoCart;
    }
    return Promise.resolve(moved.map(viewOf));
  },
};

/** SVC-10's intents, played: one per order, failed when the buyer walks away (decision 0097). */
const intents = new Map<string, PaymentIntentView>();
let gatewayDown = false;
const payments: PaymentIntentsContract = {
  open({ order: ref, amountMinor, isSynthetic }) {
    if (gatewayDown) return Promise.reject(coded('PAYMENT.GATEWAY_UNAVAILABLE'));
    const found = [...intents.values()].find((one) => one.order === ref);
    const view: PaymentIntentView = found ?? {
      intent: toDisplayId('pay', newId('pay', clock)),
      order: ref,
      state: 'created',
      failureClass: null,
      amountMinor,
      capturedMinor: 0n,
      refundedMinor: 0n,
      gateway: 'stand_in',
      createdAt: clock,
      capturedAt: null,
      isSynthetic,
    };
    intents.set(view.intent, view);
    return Promise.resolve({
      view,
      handoff: {
        intent: view.intent,
        gateway: 'stand_in',
        url: `https://pay.invalid/${view.intent}`,
      },
    });
  },
  view: (intent) => Promise.resolve(intents.get(intent) ?? null),
  forOrder: (ref) =>
    Promise.resolve([...intents.values()].find((one) => one.order === ref) ?? null),
  abandon({ intent }) {
    const found = intents.get(intent);
    if (found === undefined) return Promise.reject(coded('PAYMENT.UNKNOWN_INTENT'));
    const after: PaymentIntentView = { ...found, state: 'failed', failureClass: 'user_abandoned' };
    intents.set(intent, after);
    return Promise.resolve(after);
  },
  status: () => Promise.resolve({ kind: 'unknown' }),
  refund: () => Promise.reject(new Error('Order never refunds')),
  refunds: () => Promise.resolve([]),
  standIn: null,
};

const listings = new Map<string, FeedListing>();
const pieces = new Map<string, PublicPiece>();
/** A published one-of-one with its piece and a synthetic whole-rupee price. */
function listed(priceRupees: number | null = 1_500): { listing: string; piece: string } {
  const listingId = newUuidV7();
  const pieceId = newUuidV7();
  const piece = toDisplayId('piece', pieceId as Id<'piece'>);
  listings.set(listingId, {
    listingId,
    kind: 'unique',
    pieceId,
    craftId: newUuidV7(),
    categoryId: newUuidV7(),
    artisanId: newUuidV7(),
    slug: `sample-${listingId}`,
    text: { en_IN: { title: 'Sample piece (placeholder)', description: null }, hi_IN: null },
    craftNames: [],
    publishedAt: clock,
    version: 1,
    isSynthetic: true,
  });
  pieces.set(piece, {
    piece,
    availability: 'available',
    soldAt: null,
    heldAt: 'hub',
    shopPriceMinor: priceRupees === null ? null : String(priceRupees * 100),
    verificationRef: null,
    primaryAsset: null,
    dimensionsMm: null,
    weightG: null,
    isSynthetic: true,
  });
  return { listing: toDisplayId('listing', listingId as Id<'listing'>), piece };
}

let serviceable = true;
/** A refusal ENG-04 gives before any answer, by its code. */
let promiseRefuses: string | null = null;
const SYNC = newUuidV7();
const asked: { pieces: readonly string[]; pincode: string; kind: string }[] = [];
const promise = {
  promise(request: { pieces: readonly string[]; pincode: string; context: { kind: string } }) {
    asked.push({ pieces: request.pieces, pincode: request.pincode, kind: request.context.kind });
    if (promiseRefuses !== null) {
      return Promise.reject(Object.assign(new Error(promiseRefuses), { code: promiseRefuses }));
    }
    const pinned = {
      computation: newUuidV7(clock),
      sync: SYNC,
      rule: 'promise.policy@1',
      ruleVersionId: '019fb970-b840-7000-8000-000000000001',
    };
    const answer: DeliveryPromise = serviceable
      ? {
          ...pinned,
          outcome: 'promised',
          dispatchBy: '2026-12-23',
          deliveryEarliest: '2026-12-25',
          deliveryLatest: '2026-12-28',
          slowestPiece: request.pieces[0] ?? '',
          confidenceBp: null,
          // A lookup names the first piece's own day only, so a piece without one shows too.
          pieces:
            request.context.kind === 'lookup' && request.pieces[0] !== undefined
              ? [
                  {
                    piece: request.pieces[0],
                    path: 'hub_held',
                    departure: null,
                    dispatchBy: '2026-12-22',
                  },
                ]
              : [],
        }
      : { ...pinned, outcome: 'unserviceable' };
    return Promise.resolve(answer);
  },
};

const tokenised: { subject: string; ref: string; tokenClass: string; value: string }[] = [];
/** Each token's buyer and words: the vault's own read gives them to that buyer alone. */
const held = new Map<string, { readonly ref: string; readonly value: string }>();
const ownReads: { token: string; purpose: string; actor: string }[] = [];
/** What the vault answers instead, for one test: an erased buyer, or words Order did not write. */
let vaultSays: 'withheld_erased' | 'not_json' | 'not_words' | 'no_line2' | null = null;
const vault: VaultClient = {
  tokenise({ subject, tokenClass, value }) {
    tokenised.push({ subject: subject.type, ref: subject.ref, tokenClass, value: value.reveal() });
    const token = toDisplayId('tok', newId('tok'));
    held.set(token, { ref: subject.ref, value: value.reveal() });
    return Promise.resolve({ token, bidx: null });
  },
  detokenise: () => Promise.reject(new Error('Order reads an address only as its buyer')),
  readOwn({ token, purpose, caller }) {
    ownReads.push({ token, purpose, actor: caller.actor });
    const found = held.get(token);
    if (found?.ref !== fromDisplayId('user', caller.actor)) {
      return Promise.resolve({ kind: 'not_permitted', reason: 'PRIVACY.NOT_SUBJECT' });
    }
    if (vaultSays === 'withheld_erased') return Promise.resolve({ kind: 'withheld_erased' });
    const value =
      vaultSays === 'not_json'
        ? 'not json'
        : vaultSays === 'not_words'
          ? JSON.stringify({ name: 'Synthetic', line1: 7 })
          : vaultSays === 'no_line2'
            ? JSON.stringify({ name: 'Synthetic', line1: 'One', city: 'Two', phone: '9800000000' })
            : found.value;
    return Promise.resolve({ kind: 'value', value: Personal.of(value) });
  },
  blindIndex: () => Promise.reject(new Error('not asked')),
  hasConsent: () => Promise.resolve(false),
};
let refused = false;
/** Every permission Order asked SVC-01 for, in order. */
const permissionsAsked: string[] = [];
const access: AccessContract = {
  evaluate: ({ caller, permission }) => {
    permissionsAsked.push(permission);
    return Promise.resolve(
      refused
        ? { kind: 'deny', reason: 'ACCESS.NOT_HELD' }
        : {
            kind: 'permit',
            authority: {
              context: {
                actor: caller.actor,
                correlationId: caller.correlationId,
                isSynthetic: true,
              },
              permissionUsed: permission,
              granted: { via: 'role', roleId: '019aa000-0000-7000-8000-000000000204' },
              elevation: { kind: 'none' },
            },
          },
    );
  },
};

const deps = (): OrderDeps => ({
  pool,
  vault,
  access: () => access,
  availability: () => availability,
  promise: () => promise,
  listings: () => ({
    publishedListing: (id) => Promise.resolve(listings.get(id) ?? null),
    publishedListings: () => Promise.resolve([]),
    publishedListingIdsOfCraft: () => Promise.resolve([]),
  }),
  pieces: () => ({
    pieces: (refs) =>
      Promise.resolve(
        refs.flatMap((ref) => {
          const one = pieces.get(ref);
          return one === undefined ? [] : [one];
        }),
      ),
  }),
  payments: () => payments,
  now: () => clock,
});
const order = () => orderContract(deps());
const returnsDesk = () => ({
  queue: (caller: Caller, which: ReturnQueue) => returnQueue(deps(), caller, which),
  decide: (caller: Caller, input: Parameters<typeof decideReturn>[2]) =>
    decideReturn(deps(), caller, input),
  receive: (caller: Caller, input: Parameters<typeof receiveReturn>[2]) =>
    receiveReturn(deps(), caller, input),
});

// ---- helpers ------------------------------------------------------------------------------
const req = () => toDisplayId('req', newId('req'));
const buyer = (): Caller => ({
  actor: toDisplayId('user', newId('user')),
  onBehalfOf: null,
  sessionId: newUuidV7(),
  correlationId: req(),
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
const address = (over: Partial<Record<string, string>> = {}) => ({
  name: Personal.of(over['name'] ?? 'Synthetic Buyer'),
  line1: Personal.of(over['line1'] ?? '1 Sample Road'),
  line2: over['line2'] === undefined ? null : Personal.of(over['line2']),
  city: Personal.of(over['city'] ?? 'Sampletown'),
  phone: Personal.of(over['phone'] ?? '+91 90000 00000'),
  pincode: over['pincode'] ?? '560001',
  stateCode: over['stateCode'] ?? '29',
});
const outbox = async (eventType: string): Promise<Envelope[]> =>
  (
    await sql(`SELECT envelope FROM app.outbox WHERE event_type = $1 ORDER BY outbox_id`, [
      eventType,
    ])
  ).map((row) => parseEnvelope(row['envelope']));
const count = async (table: string) =>
  Number((await sql(`SELECT count(*)::int AS n FROM app.${table}`))[0]?.['n']);

beforeAll(async () => {
  server = await startPostgres(['DM-12']);
  pool = createPool({ ...server.connection(DATABASE, 'kalakar_order_app'), max: 4 });
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  clock = new Date(clock.getTime() + MINUTE);
  serviceable = true;
  refused = false;
  gatewayDown = false;
  vaultSays = null;
});

/** An address as the buyer sees it, every word revealed: a Personal compares equal to any other. */
const plain = (view: AddressView) => ({
  ...view,
  words:
    view.words === null
      ? null
      : {
          name: view.words.name.reveal(),
          line1: view.words.line1.reveal(),
          line2: view.words.line2?.reveal() ?? null,
          city: view.words.city.reveal(),
          phone: view.words.phone.reveal(),
        },
});

describe('addresses (DM-12 §03)', () => {
  it('keeps the optional label on the address and off the vault value', async () => {
    const me = buyer();
    const saved = await order().saveAddress(me, { ...address(), label: 'Office' });
    expect(saved.label).toBe('Office');
    expect((await order().addresses(me))[0]?.label).toBe('Office');
    expect(tokenised.at(-1)?.value).not.toContain('Office');
    expect((await order().saveAddress(me, address())).label).toBeNull();
    expect(await codeOf(order().saveAddress(me, { ...address(), label: 'Other' as 'Home' }))).toBe(
      'ORDER.BAD_ADDRESS',
    );
  });

  it("keeps the words as a vault token under the buyer's own subject, and only the area beside it", async () => {
    const me = buyer();
    const saved = await order().saveAddress(me, address());
    const [stored] = await sql(
      `SELECT principal_id, address_token, pincode, state_code, country_code, status
         FROM app.address WHERE address_id = $1`,
      [saved.address],
    );
    expect(stored).toMatchObject({
      principal_id: fromDisplayId('user', me.actor),
      pincode: '560001',
      state_code: '29',
      country_code: 'IN',
      status: 'active',
    });
    expect(String(stored?.['address_token'])).toMatch(/^tok_/);
    expect(tokenised.at(-1)).toEqual({
      subject: 'buyer',
      ref: fromDisplayId('user', me.actor),
      tokenClass: 'postal_address',
      value: JSON.stringify({
        name: 'Synthetic Buyer',
        line1: '1 Sample Road',
        line2: '',
        city: 'Sampletown',
        phone: '+91 90000 00000',
      }),
    });
    const words = {
      name: 'Synthetic Buyer',
      line1: '1 Sample Road',
      line2: null,
      city: 'Sampletown',
      phone: '+91 90000 00000',
    };
    expect(plain(saved).words).toEqual(words);
    expect((await order().addresses(me)).map(plain)).toEqual([plain(saved)]);
    expect(await order().addresses(buyer())).toEqual([]);
  });

  it("reads the words back through the vault as the buyer's own (decision 0101)", async () => {
    const me = buyer();
    const saved = await order().saveAddress(me, address({ line2: '  Flat 4 ' }));
    const before = ownReads.length;
    const [found] = await order().addresses(me);
    expect(found?.words?.line2?.reveal()).toBe('Flat 4');
    expect(found?.words?.name.reveal()).toBe('Synthetic Buyer');
    const [token] = await sql(`SELECT address_token FROM app.address WHERE address_id = $1`, [
      saved.address,
    ]);
    expect(ownReads.slice(before)).toEqual([
      {
        token: token?.['address_token'],
        purpose: 'shown to the buyer as their saved address',
        actor: me.actor,
      },
    ]);
  });

  it.each([
    ['an erased buyer', 'withheld_erased'],
    ['words that are not JSON', 'not_json'],
    ['words that are not what Order wrote', 'not_words'],
    ['words without the second line Order always writes (AI51)', 'no_line2'],
  ] as const)('shows no words for %s, and still the address', async (_name, says) => {
    const me = buyer();
    const saved = await order().saveAddress(me, address());
    vaultSays = says;
    expect((await order().addresses(me)).map(plain)).toEqual([{ ...plain(saved), words: null }]);
  });

  it.each([
    ['a pincode of five digits', { pincode: '56001' }],
    ['a pincode starting 0', { pincode: '056001' }],
    ['a state code outside 01 to 38', { stateCode: '39' }],
    ['no name', { name: '  ' }],
    ['a phone with letters', { phone: 'call me' }],
    ['a line too long', { line1: 'x'.repeat(201) }],
  ])('refuses %s, and tokenises nothing', async (_name, over) => {
    const before = tokenised.length;
    expect(await codeOf(order().saveAddress(buyer(), address(over)))).toBe('ORDER.BAD_ADDRESS');
    expect(tokenised.length).toBe(before);
  });

  it("retires the buyer's own address, and no one else's", async () => {
    const me = buyer();
    const saved = await order().saveAddress(me, address());
    expect(await codeOf(order().retireAddress(buyer(), saved.address))).toBe(
      'ORDER.UNKNOWN_ADDRESS',
    );
    await order().retireAddress(me, saved.address);
    expect(await order().addresses(me)).toEqual([]);
    expect(await codeOf(order().retireAddress(me, saved.address))).toBe('ORDER.UNKNOWN_ADDRESS');
  });

  it('asks SVC-01 first, and does nothing for a caller it refuses', async () => {
    refused = true;
    const before = tokenised.length;
    expect(await codeOf(order().saveAddress(buyer(), address()))).toBeUndefined();
    expect(tokenised.length).toBe(before);
  });
});

describe("a buyer's cart (DM-12 §03, D-20)", () => {
  it('holds a listed piece for the cart, and a second add collapses into one line', async () => {
    const me = buyer();
    const one = listed();
    const view = await order().addToCart(me, one.listing);
    expect(view.lines).toEqual([
      {
        piece: one.piece,
        listing: one.listing,
        reservation: expect.any(String),
        heldUntil: new Date(clock.getTime() + HOLD),
      },
    ]);
    const hold = holds.get(view.lines[0]?.reservation ?? '');
    expect(hold).toMatchObject({ cart: view.cart, actor: me.actor });
    const again = await order().addToCart(me, one.listing);
    expect(again.lines).toHaveLength(1);
    expect([...holds.values()].filter((h) => h.piece === one.piece)).toHaveLength(1);
    expect(await order().cart(me)).toEqual(again);
  });

  it('refuses a piece another cart holds, and keeps no line for it', async () => {
    const one = listed();
    await order().addToCart(buyer(), one.listing);
    const me = buyer();
    expect(await codeOf(order().addToCart(me, one.listing))).toBe('ORDER.NOT_AVAILABLE');
    expect((await order().cart(me)).lines).toEqual([]);
  });

  it('refuses a listing that is not published or not a one-of-one', async () => {
    const one = listed();
    const id = fromDisplayId('listing', one.listing);
    const found = listings.get(id);
    if (found === undefined) throw new Error('listed above');
    listings.set(id, { ...found, kind: 'sibling_set' });
    expect(await codeOf(order().addToCart(buyer(), one.listing))).toBe('ORDER.NOT_LISTED');
    expect(await codeOf(order().addToCart(buyer(), toDisplayId('listing', newId('listing'))))).toBe(
      'ORDER.NOT_LISTED',
    );
    expect(await codeOf(order().addToCart(buyer(), 'not-a-listing'))).toBe('ORDER.NOT_LISTED');
  });

  it('removes a piece and lets its hold go', async () => {
    const me = buyer();
    const one = listed();
    const view = await order().addToCart(me, one.listing);
    const after = await order().removeFromCart(me, one.piece);
    expect(after.lines).toEqual([]);
    expect(holds.get(view.lines[0]?.reservation ?? '')?.state).toBe('released');
  });

  it('keeps a line whose hold ran out, saying it is no longer held', async () => {
    const me = buyer();
    const one = listed();
    await order().addToCart(me, one.listing);
    clock = new Date(clock.getTime() + HOLD);
    expect((await order().cart(me)).lines).toEqual([
      { piece: one.piece, listing: one.listing, reservation: null, heldUntil: null },
    ]);
  });
});

describe("a guest's cart, and its merge at sign-in (D-20; decision 0093)", () => {
  it("holds a guest's pieces under the guest cart, by Order's own principal", async () => {
    const one = listed();
    const first = await order().guestAdd({
      guestCart: null,
      listing: one.listing,
      correlationId: req(),
      isSynthetic: true,
    });
    expect(holds.get(first.reservation)).toMatchObject({
      cart: first.guestCart,
      actor: GUEST_ACTOR,
    });
    const two = listed();
    const second = await order().guestAdd({
      guestCart: first.guestCart,
      listing: two.listing,
      correlationId: req(),
      isSynthetic: true,
    });
    expect(second.guestCart).toBe(first.guestCart);
    const view = await order().guestCart(first.guestCart, [one.listing, two.listing], {
      isSynthetic: true,
    });
    expect(view.lines.map(({ piece }) => piece)).toEqual([one.piece, two.piece]);
    expect(view.lines.every(({ reservation }) => reservation !== null)).toBe(true);
    await order().guestRemove({
      guestCart: first.guestCart,
      piece: two.piece,
      correlationId: req(),
    });
    expect(holds.get(second.reservation)?.state).toBe('released');
  });

  it("collapses the guest's lines into the buyer's, once, and moves the live holds", async () => {
    const me = buyer();
    const mine = listed();
    await order().addToCart(me, mine.listing);
    const [a, b] = [listed(), listed()];
    const guest = await order().guestAdd({
      guestCart: null,
      listing: a.listing,
      correlationId: req(),
      isSynthetic: true,
    });
    await order().guestAdd({
      guestCart: guest.guestCart,
      listing: b.listing,
      correlationId: req(),
      isSynthetic: true,
    });
    clock = new Date(clock.getTime() + 1_000);
    // b's listing is taken off sale before the guest signs in: its line is left behind.
    listings.delete(fromDisplayId('listing', b.listing));
    const merged = await order().mergeGuestCart(me, {
      guestCart: guest.guestCart,
      listings: [a.listing, b.listing, mine.listing],
    });
    expect(merged.lines.map(({ piece }) => piece)).toEqual([mine.piece, a.piece]);
    expect(holds.get(guest.reservation)).toMatchObject({
      cart: merged.cart,
      movedFrom: guest.guestCart,
    });
    expect(
      await sql(
        `SELECT into_cart_id, had_capped_line FROM app.cart_merge WHERE guest_cart_id = $1`,
        [guest.guestCart],
      ),
    ).toEqual([{ into_cart_id: merged.cart, had_capped_line: false }]);
    // A merge retried adds nothing.
    const again = await order().mergeGuestCart(me, {
      guestCart: guest.guestCart,
      listings: [listed().listing],
    });
    expect(again.lines.map(({ piece }) => piece)).toEqual([mine.piece, a.piece]);
  });

  it('refuses a guest cart that is not a cart', async () => {
    expect(
      await codeOf(order().mergeGuestCart(buyer(), { guestCart: 'not-a-cart', listings: [] })),
    ).toBe('ORDER.BAD_REQUEST');
    expect(
      await codeOf(
        order().guestAdd({
          guestCart: 'not-a-cart',
          listing: listed().listing,
          correlationId: req(),
          isSynthetic: true,
        }),
      ),
    ).toBe('ORDER.BAD_REQUEST');
  });
});

describe('checkout: an order placed (DM-12 §04 to §06, §08)', () => {
  async function ready(prices: (number | null)[] = [1_500, 2_500]) {
    const me = buyer();
    const where = await order().saveAddress(me, address({ pincode: '110001', stateCode: '07' }));
    const items = prices.map((price) => listed(price));
    for (const item of items) {
      clock = new Date(clock.getTime() + 1_000);
      await order().addToCart(me, item.listing);
    }
    return { me, where, items };
  }

  it('places the cart under the checkout promise, every piece bound to its hold', async () => {
    const { me, where, items } = await ready();
    const cartId = (await order().cart(me)).cart;
    const placed = await order().placeOrder(me, { address: where.address });
    expect(placed).toMatchObject({
      state: 'placed',
      payableMinor: '400000',
      lines: [
        { lineNo: 1, piece: items[0]?.piece, listing: items[0]?.listing, unitPriceMinor: '150000' },
        { lineNo: 2, piece: items[1]?.piece, listing: items[1]?.listing, unitPriceMinor: '250000' },
      ],
      promise: {
        dispatchBy: '2026-12-23',
        deliveryEarliest: '2026-12-25',
        deliveryLatest: '2026-12-28',
        displayedText:
          'Dispatched by Wednesday 23 December. Delivered between Friday 25 and Monday 28 December.',
      },
      timeline: [
        { kind: 'order_placed', confidence: 'confirmed', expectedOn: null },
        { kind: 'expected_delivery', confidence: 'expected', expectedOn: '2026-12-28' },
      ],
      cancelReason: null,
    });
    expect(asked.at(-1)).toEqual({
      pieces: items.map(({ piece }) => piece),
      pincode: '110001',
      kind: 'checkout',
    });
    const orderId = fromDisplayId('order', placed.order);
    const allocations = await sql(
      `SELECT a.state, a.piece_id, a.reservation_id FROM app.allocation a
         JOIN app.order_line l USING (order_line_id) WHERE a.order_id = $1 ORDER BY l.line_no`,
      [orderId],
    );
    const heldNow = await availability.heldFor(cartId ?? '');
    expect(allocations).toEqual(
      items.map(({ piece }) => ({
        state: 'awaiting_confirmation',
        piece_id: fromDisplayId('piece', piece),
        reservation_id: fromDisplayId(
          'resv',
          heldNow.find((h) => h.pieces.includes(piece))?.reservation ?? '',
        ),
      })),
    );
    expect(await sql(`SELECT status FROM app.cart WHERE cart_id = $1`, [cartId])).toEqual([
      { status: 'checked_out' },
    ]);
    const [event] = (await outbox('OrderPlaced')).filter((e) => e.aggregate_id === placed.order);
    expect(event?.actor).toBe(me.actor);
    expect(event?.payload).toMatchObject({
      buyer_ref: me.actor,
      items_total_minor: '400000',
      payable_minor: '400000',
      promise: {
        revision_no: 1,
        engine_rule_ref: 'promise.policy@1',
        serviceability_sync_id: SYNC,
        promise_confidence_bp: null,
      },
    });
    expect(JSON.stringify(event?.payload)).not.toContain('Sample Road');
    expect(await order().orders(me)).toEqual([placed]);
    expect(await order().order(me, placed.order)).toEqual(placed);
    expect(await codeOf(order().order(buyer(), placed.order))).toBe('ORDER.UNKNOWN_ORDER');
  });

  it('asks again for a hold that ran out while the buyer chose an address', async () => {
    const { me, where, items } = await ready([1_200]);
    clock = new Date(clock.getTime() + HOLD);
    const placed = await order().placeOrder(me, { address: where.address });
    expect(placed.state).toBe('placed');
    expect([...holds.values()].filter((h) => h.piece === items[0]?.piece && live(h))).toHaveLength(
      1,
    );
  });

  it.each<[string, (setup: Awaited<ReturnType<typeof ready>>) => void | Promise<void>, string]>([
    [
      'a piece taken by someone else meanwhile',
      async ({ items }) => {
        clock = new Date(clock.getTime() + HOLD);
        await availability.reserve({
          cart: newUuidV7(),
          piece: items[0]?.piece ?? '',
          actor: GUEST_ACTOR,
          correlationId: req(),
          isSynthetic: true,
        });
      },
      'ORDER.NOT_AVAILABLE',
    ],
    ['a pincode no courier serves', () => void (serviceable = false), 'ORDER.UNSERVICEABLE'],
    [
      'a listing taken off sale meanwhile',
      ({ items }) => void listings.delete(fromDisplayId('listing', items[0]?.listing ?? '')),
      'ORDER.NOT_LISTED',
    ],
  ])('refuses %s, and places nothing', async (_name, change, code) => {
    const setup = await ready([1_000]);
    await change(setup);
    const before = await count('customer_order');
    expect(await codeOf(order().placeOrder(setup.me, { address: setup.where.address }))).toBe(code);
    expect(await count('customer_order')).toBe(before);
    expect((await order().cart(setup.me)).lines).toHaveLength(1);
  });

  it('refuses a piece with no price yet, an empty cart, and an address that is not the buyer’s', async () => {
    const unpriced = await ready([null]);
    expect(await codeOf(order().placeOrder(unpriced.me, { address: unpriced.where.address }))).toBe(
      'ORDER.NO_PRICE',
    );
    const me = buyer();
    const mine = await order().saveAddress(me, address());
    expect(await codeOf(order().placeOrder(me, { address: mine.address }))).toBe(
      'ORDER.EMPTY_CART',
    );
    const other = await ready([900]);
    expect(await codeOf(order().placeOrder(other.me, { address: mine.address }))).toBe(
      'ORDER.UNKNOWN_ADDRESS',
    );
  });

  it('checks a cart out once: two checkouts at once make one order', async () => {
    const { me, where } = await ready([700]);
    const results = await Promise.allSettled([
      order().placeOrder(me, { address: where.address }),
      order().placeOrder(me, { address: where.address }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await order().orders(me)).toHaveLength(1);
  });
});

describe('a pincode check before checkout (DM-18 §09: a lookup)', () => {
  it("quotes in the checkout's own words, each piece its own day, and records nothing", async () => {
    const one = listed();
    const two = listed();
    asked.length = 0;
    const before = await count('order_promise');
    const answer = await order().quote({
      pincode: '560038',
      listings: [one.listing, two.listing],
      correlationId: toDisplayId('req', newId('req')),
      isSynthetic: true,
    });
    expect(answer).toEqual({
      outcome: 'promised',
      text: 'Dispatched by Wednesday 23 December. Delivered between Friday 25 and Monday 28 December.',
      deliveryEarliest: '2026-12-25',
      deliveryLatest: '2026-12-28',
      pieces: [
        { listing: one.listing, piece: one.piece, text: 'Dispatched by Tuesday 22 December.' },
        { listing: two.listing, piece: two.piece, text: null },
      ],
    });
    expect(asked).toEqual([{ pieces: [one.piece, two.piece], pincode: '560038', kind: 'lookup' }]);
    expect(await count('order_promise')).toBe(before);
  });

  it('says where no courier goes, and where nothing can be promised yet', async () => {
    const one = listed();
    const ask = () =>
      order().quote({
        pincode: '190001',
        listings: [one.listing],
        correlationId: toDisplayId('req', newId('req')),
        isSynthetic: true,
      });
    serviceable = false;
    try {
      expect(await ask()).toEqual({ outcome: 'unserviceable' });
    } finally {
      serviceable = true;
    }
    for (const code of ['PROMISE.NO_SYNC', 'PROMISE.NO_DEPARTURE', 'PROMISE.NOT_PROMISABLE']) {
      promiseRefuses = code;
      try {
        expect(await ask()).toEqual({ outcome: 'unknown' });
      } finally {
        promiseRefuses = null;
      }
    }
    promiseRefuses = 'PROMISE.NO_POLICY';
    try {
      await expect(ask()).rejects.toMatchObject({ code: 'PROMISE.NO_POLICY' });
    } finally {
      promiseRefuses = null;
    }
  });

  it('refuses a pincode of another shape, no listing, a listing twice and one not listed', async () => {
    const one = listed();
    const ask = (pincode: string, given: string[], isSynthetic = true) =>
      order().quote({
        pincode,
        listings: given,
        correlationId: toDisplayId('req', newId('req')),
        isSynthetic,
      });
    for (const pin of ['056003', '56003', '5600381', 'abcdef']) {
      await expect(ask(pin, [one.listing])).rejects.toMatchObject({ code: 'ORDER.BAD_PINCODE' });
    }
    await expect(ask('560038', [])).rejects.toMatchObject({ code: 'ORDER.BAD_REQUEST' });
    await expect(ask('560038', [one.listing, one.listing])).rejects.toMatchObject({
      code: 'ORDER.BAD_REQUEST',
    });
    await expect(ask('560038', [one.listing], false)).rejects.toMatchObject({
      code: 'ORDER.NOT_LISTED',
    });
    await expect(
      ask(
        '560038',
        Array.from({ length: 21 }, () => listed().listing),
      ),
    ).rejects.toMatchObject({ code: 'ORDER.BAD_REQUEST' });
  });
});

describe('a hold that ends before payment (DM-11 §09; decision 0093)', () => {
  const ended = (
    reservation: string,
    kind: 'expired' | 'released',
    piece: string = toDisplayId('piece', newId('piece')),
  ): Envelope => {
    const context = {
      actor: 'system:availability.sweeper',
      correlationId: req(),
      isSynthetic: true,
    };
    const draft =
      kind === 'expired'
        ? ReservationExpired.create({
            aggregateId: reservation,
            context,
            occurredAt: clock,
            payload: { reason_code: 'RESV.HOLD_TTL', pieces: [{ piece_ref: piece, seq: 2 }] },
          })
        : ReservationReleased.create({
            aggregateId: reservation,
            context,
            occurredAt: clock,
            payload: {
              reason_code: 'RESV.PIECE_WITHDRAWN',
              closed_from: 'held',
              payment_failure_class: null,
              pieces: [{ piece_ref: piece, seq: 2 }],
            },
          });
    return { ...draft, recorded_at: rfc3339(clock) };
  };

  async function placedOrder() {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    const items = [listed(1_100), listed(1_300)];
    for (const item of items) {
      clock = new Date(clock.getTime() + 1_000);
      await order().addToCart(me, item.listing);
    }
    const cartId = (await order().cart(me)).cart ?? '';
    const reservations = (await availability.heldFor(cartId)).map(({ reservation }) => reservation);
    return { me, placed: await order().placeOrder(me, { address: where.address }), reservations };
  }

  it('cancels the placed order, releases every object, and tells the buyer', async () => {
    const { me, placed, reservations } = await placedOrder();
    clock = new Date(clock.getTime() + HOLD);
    await reservationEnds(pool).handle(ended(reservations[0] ?? '', 'expired'));
    const after = await order().order(me, placed.order);
    expect(after).toMatchObject({ state: 'cancelled', cancelReason: 'ORDER.PAYMENT_FAILED' });
    expect(after.timeline.map(({ kind }) => kind)).toEqual([
      'order_placed',
      'expected_delivery',
      'cancelled',
    ]);
    expect(
      await sql(
        `SELECT state, close_reason_code FROM app.allocation WHERE order_id = $1
          ORDER BY reservation_id = $2 DESC`,
        [fromDisplayId('order', placed.order), fromDisplayId('resv', reservations[0] ?? '')],
      ),
    ).toEqual([
      { state: 'released', close_reason_code: 'ALLOC.HOLD_EXPIRED' },
      { state: 'released', close_reason_code: 'ALLOC.ORDER_CANCELLED' },
    ]);
    const cancelled = (await outbox('OrderCancelled')).filter(
      (e) => e.aggregate_id === placed.order,
    );
    expect(cancelled.map((e) => e.payload)).toEqual([
      { reason_code: 'ORDER.PAYMENT_FAILED', refund_owed: false, coupon_redemption_id: null },
    ]);
    // The other hold's end, and a redelivery, change nothing more.
    await reservationEnds(pool).handle(ended(reservations[1] ?? '', 'expired'));
    expect(
      (await outbox('OrderCancelled')).filter((e) => e.aggregate_id === placed.order),
    ).toHaveLength(1);
  });

  it('names why a hold released for another reason ended', async () => {
    const { placed, reservations } = await placedOrder();
    await reservationEnds(pool).handle(ended(reservations[1] ?? '', 'released'));
    expect(
      await sql(
        `SELECT close_reason_code FROM app.allocation WHERE order_id = $1 AND reservation_id = $2`,
        [fromDisplayId('order', placed.order), fromDisplayId('resv', reservations[1] ?? '')],
      ),
    ).toEqual([{ close_reason_code: 'ALLOC.PIECE_WITHDRAWN' }]);
  });

  it('leaves alone a hold no placed order binds', async () => {
    const before = await count('timeline_entry');
    await reservationEnds(pool).handle(ended(toDisplayId('resv', newId('resv')), 'expired'));
    expect(await count('timeline_entry')).toBe(before);
  });
});

describe('what fault batch AE found', () => {
  it('shows a piece whose payment is in flight as no longer held for browsing (AE09)', async () => {
    const me = buyer();
    const one = listed();
    const view = await order().addToCart(me, one.listing);
    const hold = holds.get(view.lines[0]?.reservation ?? '');
    if (hold === undefined) throw new Error('held above');
    hold.state = 'payment_pending';
    expect((await order().cart(me)).lines).toEqual([
      { piece: one.piece, listing: one.listing, reservation: null, heldUntil: null },
    ]);
  });

  it('asks again only for the piece whose hold ran out, beside one still held (AE16)', async () => {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    const [first, second] = [listed(800), listed(900)];
    await order().addToCart(me, first.listing);
    clock = new Date(clock.getTime() + 10 * MINUTE);
    await order().addToCart(me, second.listing);
    clock = new Date(clock.getTime() + 6 * MINUTE);
    const placed = await order().placeOrder(me, { address: where.address });
    const bound = await sql(`SELECT reservation_id FROM app.allocation WHERE order_id = $1`, [
      fromDisplayId('order', placed.order),
    ]);
    const liveNow = [...holds.values()].filter(
      (h) => live(h) && (h.piece === first.piece || h.piece === second.piece),
    );
    expect(liveNow).toHaveLength(2);
    expect(bound.map((row) => row['reservation_id']).sort()).toEqual(
      liveNow.map((h) => fromDisplayId('resv', h.reservation)).sort(),
    );
  });

  it('refuses a second checkout of one cart by name, never with a database error (AE18)', async () => {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    await order().addToCart(me, listed(600).listing);
    const results = await Promise.allSettled([
      order().placeOrder(me, { address: where.address }),
      order().placeOrder(me, { address: where.address }),
      order().placeOrder(me, { address: where.address }),
    ]);
    const codes = results.flatMap((r) =>
      r.status === 'rejected' ? [(r.reason as { code?: string }).code] : [],
    );
    expect(codes).toHaveLength(2);
    for (const code of codes) expect(['ORDER.CART_CHANGED', 'ORDER.EMPTY_CART']).toContain(code);
  });

  it('keys the expected delivery by the promise it came from (AE21)', async () => {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    await order().addToCart(me, listed(700).listing);
    const placed = await order().placeOrder(me, { address: where.address });
    const orderId = fromDisplayId('order', placed.order);
    expect(
      await sql(
        `SELECT t.entry_kind, t.source_event_id = o.order_id AS by_order,
                t.source_event_id = p.order_promise_id AS by_promise
           FROM app.timeline_entry t JOIN app.customer_order o USING (order_id)
           JOIN app.order_promise p ON p.order_id = o.order_id AND p.revision_no = 1
          WHERE t.order_id = $1 ORDER BY t.entry_kind`,
        [orderId],
      ),
    ).toEqual([
      { entry_kind: 'expected_delivery', by_order: false, by_promise: true },
      { entry_kind: 'order_placed', by_order: true, by_promise: false },
    ]);
  });

  it("cancels nothing when a substitute's hold ends on an order already paid (AE23)", async () => {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    await order().addToCart(me, listed(1_000).listing);
    const placed = await order().placeOrder(me, { address: where.address });
    const orderId = fromDisplayId('order', placed.order);
    const substitute = toDisplayId('resv', newId('resv'));
    // Paid and being fulfilled, and a sibling substituted after a failed inspection (F-03): its
    // allocation awaits its own reservation's confirmation. Written as SVC-10 and ENG-01 would.
    await sql(
      `WITH a AS (
         UPDATE app.allocation SET state = 'confirmed', confirmation_event_id = $2, confirmed_at = $3
          WHERE order_id = $1 RETURNING allocation_id, order_line_id, piece_id)
       SELECT 1 FROM a`,
      [orderId, newUuidV7(), clock],
    );
    await sql(
      `UPDATE app.customer_order SET state = 'paid', payment_intent_id = $2, capture_event_id = $3,
              paid_at = $4 WHERE order_id = $1`,
      [orderId, newUuidV7(), newUuidV7(), clock],
    );
    await sql(`UPDATE app.customer_order SET state = 'fulfilling' WHERE order_id = $1`, [orderId]);
    await sql(
      `WITH old AS (
         UPDATE app.allocation SET state = 'superseded', closed_at = $3,
                close_reason_code = 'ALLOC.SUBSTITUTED'
          WHERE order_id = $1 RETURNING allocation_id, order_line_id, piece_id)
       INSERT INTO app.allocation (allocation_id, order_line_id, order_id, piece_id, reservation_id,
         state, replaces_allocation_id, replaced_piece_id, replacement_kind)
       SELECT $4, old.order_line_id, $1, $5, $2, 'awaiting_confirmation', old.allocation_id,
              old.piece_id, 'substitution' FROM old`,
      [orderId, fromDisplayId('resv', substitute), clock, newUuidV7(), newUuidV7()],
    );
    const draft = ReservationExpired.create({
      aggregateId: substitute,
      context: { actor: 'system:availability.sweeper', correlationId: req(), isSynthetic: true },
      occurredAt: clock,
      payload: {
        reason_code: 'RESV.HOLD_TTL',
        pieces: [{ piece_ref: toDisplayId('piece', newId('piece')), seq: 2 }],
      },
    });
    await reservationEnds(pool).handle({ ...draft, recorded_at: rfc3339(clock) });
    const after = await order().order(me, placed.order);
    expect(after.state).toBe('fulfilling');
    // Nothing of a cancellation either: the substitute still awaits, the buyer is told nothing.
    expect(after.timeline.map(({ kind }) => kind)).not.toContain('cancelled');
    expect(
      await sql(`SELECT state FROM app.allocation WHERE reservation_id = $1`, [
        fromDisplayId('resv', substitute),
      ]),
    ).toEqual([{ state: 'awaiting_confirmation' }]);
    expect((await outbox('OrderCancelled')).filter((e) => e.aggregate_id === placed.order)).toEqual(
      [],
    );
  });
});

describe('paying for an order (DM-12 §04, DM-11 §09; decision 0097)', () => {
  const commands = () => orderCommands(deps());
  const engine = () => ({ actor: 'system:eng_order.saga_runner', correlationId: req() });
  const at = () => ({
    actor: 'system:payment.gateway_recorder',
    correlationId: req(),
    isSynthetic: true,
  });

  async function placedOrder(prices: number[] = [1_100, 1_300]) {
    const me = buyer();
    const where = await order().saveAddress(me, address());
    const items = prices.map((price) => listed(price));
    for (const item of items) {
      clock = new Date(clock.getTime() + 1_000);
      await order().addToCart(me, item.listing);
    }
    const placed = await order().placeOrder(me, { address: where.address });
    return { me, placed, items };
  }
  const captureOf = (placed: { order: string }, intent: string, amount: string): Envelope => ({
    ...PaymentCaptured.create({
      aggregateId: intent,
      context: at(),
      occurredAt: clock,
      payload: {
        order_ref: placed.order,
        currency_code: 'INR',
        captured_minor: amount,
        method: 'upi',
        captured_at: rfc3339(clock),
      },
    }),
    recorded_at: rfc3339(clock),
  });
  const confirmedOf = (
    reservation: string,
    piece: string,
    placed: { order: string },
    intent: string,
    rebindOf: string | null = null,
  ): Envelope => ({
    ...ReservationConfirmed.create({
      aggregateId: reservation,
      context: at(),
      occurredAt: clock,
      payload: {
        origin: rebindOf === null ? 'cart_hold' : 'late_capture_rebind',
        order_ref: placed.order,
        payment_intent_ref: intent,
        capture_event_id: newUuidV7(clock),
        rebind_of_ref: rebindOf,
        substitutes_ref: null,
        pieces: [{ piece_ref: piece, seq: 2 }],
      },
    }),
    recorded_at: rfc3339(clock),
  });
  const holdsOf = (placedPieces: readonly string[]) =>
    [...holds.values()].filter((h) => placedPieces.includes(h.piece));

  it('begins payment: an intent for the order and every hold moved to payment, once', async () => {
    const { me, placed, items } = await placedOrder();
    const first = await order().pay(me, placed.order);
    expect(first.url).toMatch(/^https:\/\/pay\.invalid\/pay_/);
    expect(first.order.paymentIntent).toMatch(/^pay_/);
    expect(holdsOf(items.map((i) => i.piece)).map((h) => h.state)).toEqual([
      'payment_pending',
      'payment_pending',
    ]);
    const again = await order().pay(me, placed.order);
    expect(again.url).toBe(first.url);
    expect(intents.get(first.order.paymentIntent ?? '')?.amountMinor).toBe(240_000n);
  });

  it("refuses to pay another buyer's order, one whose hold ended, and says when nothing can be charged", async () => {
    const { me, placed } = await placedOrder();
    expect(await codeOf(order().pay(buyer(), placed.order))).toBe('ORDER.UNKNOWN_ORDER');
    gatewayDown = true;
    expect(await codeOf(order().pay(me, placed.order))).toBe('ORDER.PAYMENT_UNAVAILABLE');
    gatewayDown = false;
    clock = new Date(clock.getTime() + HOLD);
    expect(await codeOf(order().pay(me, placed.order))).toBe('ORDER.HOLD_ENDED');
  });

  it('is paid once it holds the capture and every confirmation, in either order, and tells everyone once', async () => {
    for (const captureFirst of [true, false]) {
      const { me, placed, items } = await placedOrder();
      const { order: paying } = await order().pay(me, placed.order);
      const intent = paying.paymentIntent ?? '';
      const confirmEach = async () => {
        for (const hold of holdsOf(items.map((i) => i.piece))) {
          await confirmations(pool).handle(
            confirmedOf(hold.reservation, hold.piece, placed, intent),
          );
        }
      };
      if (captureFirst) {
        await paymentFacts(pool).handle(captureOf(placed, intent, '240000'));
        expect((await order().order(me, placed.order)).state).toBe('placed');
        await confirmEach();
      } else {
        await confirmEach();
        expect((await order().order(me, placed.order)).state).toBe('placed');
        await paymentFacts(pool).handle(captureOf(placed, intent, '240000'));
      }
      const after = await order().order(me, placed.order);
      expect(after.state).toBe('paid');
      expect(after.timeline.map(({ kind }) => kind)).toContain('payment_confirmed');
      const told = (await outbox('OrderPaid')).filter((e) => e.aggregate_id === placed.order);
      expect(told).toHaveLength(1);
      expect(told[0]?.payload).toMatchObject({
        payment_intent_ref: intent,
        payable_minor: '240000',
        allocations: items.map((item, i) =>
          expect.objectContaining({ line_no: i + 1, piece_ref: item.piece }),
        ),
      });
    }
  });

  const failedIntent = (intent: string | null) => {
    const found = intents.get(intent ?? '');
    if (found !== undefined) {
      intents.set(found.intent, { ...found, state: 'failed', failureClass: 'user_declined' });
    }
  };

  it('binds a buyer notification to a persisted payment attempt in the same scope', async () => {
    const { me, placed } = await placedOrder();
    const { order: paying } = await order().pay(me, placed.order);
    const intent = paying.paymentIntent ?? '';
    const lookup = paymentRecipient(deps());
    // Invoices have no intent lookup to catch a missing SQL scope check.
    const invoice = { kind: 'invoice', grossMinor: placed.payableMinor } as const;
    expect(await lookup.buyerFor(placed.order, true, invoice)).toBe(me.actor);
    expect(await lookup.buyerFor(placed.order, false, invoice)).toBeNull();
    expect(await lookup.buyerFor(placed.order, true, { ...invoice, grossMinor: '1' })).toBeNull();
    const fact = { kind: 'failure', intent } as const;
    expect(await lookup.buyerFor(placed.order, true, fact)).toBeNull();
    failedIntent(intent);
    expect(await lookup.buyerFor(placed.order, true, fact)).toBe(me.actor);
    expect(await lookup.buyerFor(placed.order, false, fact)).toBeNull();
    expect(
      await lookup.buyerFor(placed.order, true, {
        ...fact,
        intent: toDisplayId('pay', newId('pay')),
      }),
    ).toBeNull();
    const another = await placedOrder();
    expect(await lookup.buyerFor(another.placed.order, true, fact)).toBeNull();
  });

  it('puts a failed payment’s pieces back in the bag and keeps the order for a late capture', async () => {
    const { me, placed, items } = await placedOrder();
    const { order: paying } = await order().pay(me, placed.order);
    failedIntent(paying.paymentIntent);
    await commands().paymentFailed({ order: placed.order, ...engine() });
    await commands().paymentFailed({ order: placed.order, ...engine() });
    const state = await commands().state(placed.order);
    expect(state).toMatchObject({ state: 'placed', paymentIntent: paying.paymentIntent });
    expect(state?.allocations.map((a) => a.state)).toEqual([
      'awaiting_confirmation',
      'awaiting_confirmation',
    ]);
    expect((await order().cart(me)).lines.map((l) => l.piece).toSorted()).toEqual(
      items.map((i) => i.piece).toSorted(),
    );
    expect(await codeOf(order().pay(me, placed.order))).toBe('ORDER.NOT_PAYABLE');
  });

  it('gives up the failed order when the buyer checks the same pieces out again', async () => {
    const { me, placed, items } = await placedOrder([1_250]);
    const { order: paying } = await order().pay(me, placed.order);
    failedIntent(paying.paymentIntent);
    await commands().paymentFailed({ order: placed.order, ...engine() });
    // SVC-08 released them on the failure; the bag holds them again.
    for (const hold of holdsOf(items.map((i) => i.piece))) hold.state = 'released';
    for (const item of items) await order().addToCart(me, item.listing);
    const where = (await order().addresses(me))[0]?.address ?? '';
    const again = await order().placeOrder(me, { address: where });
    expect(again.order).not.toBe(placed.order);
    expect(await order().order(me, placed.order)).toMatchObject({
      state: 'cancelled',
      cancelReason: 'ORDER.PAYMENT_FAILED',
    });
    expect(
      (await outbox('OrderCancelled'))
        .filter((e) => e.aggregate_id === placed.order)
        .map((e) => e.payload),
    ).toEqual([
      { reason_code: 'ORDER.PAYMENT_FAILED', refund_owed: false, coupon_redemption_id: null },
    ]);
  });

  it('is paid by a late capture re-bound to the same pieces, each replacing its original (F-16)', async () => {
    const { me, placed, items } = await placedOrder([1_700]);
    const { order: paying } = await order().pay(me, placed.order);
    const intent = paying.paymentIntent ?? '';
    await commands().paymentFailed({ order: placed.order, ...engine() });
    const [original] = holdsOf(items.map((i) => i.piece));
    const rebound = toDisplayId('resv', newId('resv', clock));
    await paymentFacts(pool).handle(captureOf(placed, intent, '170000'));
    await confirmations(pool).handle(
      confirmedOf(rebound, items[0]?.piece ?? '', placed, intent, original?.reservation ?? ''),
    );
    expect((await order().order(me, placed.order)).state).toBe('paid');
    expect(
      await sql(
        `SELECT state, replacement_kind, replaces_allocation_id IS NOT NULL AS replaces
           FROM app.allocation WHERE order_id = $1 ORDER BY state`,
        [fromDisplayId('order', placed.order)],
      ),
    ).toEqual([
      { state: 'confirmed', replacement_kind: 'rebind', replaces: true },
      { state: 'superseded', replacement_kind: null, replaces: false },
    ]);
    // Out of the bag again: it is the buyer's.
    expect((await order().cart(me)).lines).toEqual([]);
  });

  it('cancels by ENG-01’s command, once, and never revives a cancelled order with a capture', async () => {
    const { me, placed } = await placedOrder([900]);
    const { order: paying } = await order().pay(me, placed.order);
    await commands().paymentFailed({ order: placed.order, ...engine() });
    await commands().cancel({
      order: placed.order,
      reason: 'ORDER.LATE_CAPTURE_REFUND',
      refundOwed: true,
      ...engine(),
    });
    await commands().cancel({
      order: placed.order,
      reason: 'ORDER.LATE_CAPTURE_REFUND',
      refundOwed: true,
      ...engine(),
    });
    expect(
      (await outbox('OrderCancelled'))
        .filter((e) => e.aggregate_id === placed.order)
        .map((e) => e.payload),
    ).toEqual([
      { reason_code: 'ORDER.LATE_CAPTURE_REFUND', refund_owed: true, coupon_redemption_id: null },
    ]);
    await paymentFacts(pool).handle(captureOf(placed, paying.paymentIntent ?? '', '90000'));
    const after = await order().order(me, placed.order);
    expect(after).toMatchObject({ state: 'cancelled', cancelReason: 'ORDER.LATE_CAPTURE_REFUND' });
    expect(
      await codeOf(
        commands().cancel({
          order: (await placedOrder()).placed.order,
          reason: 'ORDER.QC_FULL_REFUND',
          refundOwed: true,
          ...engine(),
        }),
      ),
    ).toBe('ORDER.NOT_CANCELLABLE');
    expect(
      await codeOf(
        commands().cancel({
          order: 'order_x',
          reason: 'ORDER.PAYMENT_FAILED',
          refundOwed: false,
          ...engine(),
        }),
      ),
    ).toBe('ORDER.BAD_REQUEST');
  });

  it('leaves a release from a payment in flight to ENG-01, and puts a refund on the timeline', async () => {
    const { me, placed, items } = await placedOrder([800]);
    await order().pay(me, placed.order);
    const [hold] = holdsOf(items.map((i) => i.piece));
    const released: Envelope = {
      ...ReservationReleased.create({
        aggregateId: hold?.reservation ?? '',
        context: at(),
        occurredAt: clock,
        payload: {
          reason_code: 'RESV.PAYMENT_FAILED',
          closed_from: 'payment_pending',
          payment_failure_class: 'user_declined',
          pieces: [{ piece_ref: hold?.piece ?? '', seq: 2 }],
        },
      }),
      recorded_at: rfc3339(clock),
    };
    await reservationEnds(pool).handle(released);
    expect((await order().order(me, placed.order)).state).toBe('placed');
    const refunded: Envelope = {
      ...RefundCompleted.create({
        aggregateId: toDisplayId('pay', newId('pay')),
        context: at(),
        occurredAt: clock,
        payload: {
          order_ref: placed.order,
          refund_ref: newUuidV7(clock),
          currency_code: 'INR',
          refunded_minor: '80000',
          reason_code: 'REFUND.LATE_CAPTURE',
          credit_note_ref: null,
          completed_at: rfc3339(clock),
        },
      }),
      recorded_at: rfc3339(clock),
    };
    await paymentFacts(pool).handle(refunded);
    expect((await order().order(me, placed.order)).timeline.map((t) => t.kind)).toContain(
      'refunded',
    );
  });

  it('asks the gateway before calling a payment abandoned', async () => {
    const { me, placed } = await placedOrder([600]);
    const { order: paying } = await order().pay(me, placed.order);
    await order().abandonPayment(me, placed.order);
    expect(intents.get(paying.paymentIntent ?? '')?.state).toBe('failed');
  });

  /** An order paid: the capture and every confirmation recorded. */
  async function paidOrder(prices: number[] = [1_100]) {
    const { me, placed, items } = await placedOrder(prices);
    const { order: paying } = await order().pay(me, placed.order);
    const intent = paying.paymentIntent ?? '';
    await paymentFacts(pool).handle(
      captureOf(placed, intent, String(prices.reduce((a, b) => a + b, 0) * 100)),
    );
    for (const hold of holdsOf(items.map((i) => i.piece))) {
      await confirmations(pool).handle(confirmedOf(hold.reservation, hold.piece, placed, intent));
    }
    return { me, placed, items };
  }
  const hubEvent = (
    kind: 'QCPassed' | 'ItemPacked' | 'ItemDispatched',
    piece: string,
  ): Envelope => {
    const shared = { aggregateId: piece, context: at(), occurredAt: clock };
    const draft =
      kind === 'QCPassed'
        ? QCPassed.create({
            ...shared,
            payload: {
              piece_ref: piece,
              qc_ref: toDisplayId('qc', newId('qc')),
              attempt_no: 1,
              craft_ref: toDisplayId('craft', newId('craft')),
              checklist_version: 'qc.checklist.sample@1',
              items_checked: 2,
              inspector: toDisplayId('user', newId('user')),
              inspected_at: rfc3339(clock),
              reason_code: 'QC.PASSED',
            },
          })
        : kind === 'ItemPacked'
          ? ItemPacked.create({
              ...shared,
              payload: {
                piece_ref: piece,
                hub_ref: newUuidV7(),
                order_ref: null,
                fragility_class: 'fragile',
                spec_version: 'packing.spec@1',
                gross_weight_g: 800,
                length_mm: 300,
                width_mm: 200,
                height_mm: 100,
                packed_at: rfc3339(clock),
              },
            })
          : ItemDispatched.create({
              ...shared,
              payload: {
                piece_ref: piece,
                hub_ref: newUuidV7(),
                courier_code: 'STANDIN',
                awb: 'SI0000000042',
                dispatched_at: rfc3339(clock),
              },
            });
    return { ...draft, recorded_at: rfc3339(clock) };
  };
  const scan = (
    shipment: string,
    status: 'handed_over' | 'in_transit' | 'delivered' | 'lost',
  ): Envelope => ({
    ...ConsignmentStatusChanged.create({
      aggregateId: shipment,
      context: at(),
      occurredAt: clock,
      payload: {
        consignment_ref: newUuidV7(clock),
        courier_code: 'STANDIN',
        awb: 'SI0000000042',
        corporate_delivery_ref: null,
        from_status: null,
        status,
        reason_code: status === 'lost' ? 'SHIP.LOST_IN_TRANSIT' : null,
        occurred_at: rfc3339(clock),
      },
    }),
    recorded_at: rfc3339(clock),
  });
  const shipmentsOf = async (ref: string) =>
    sql(
      `SELECT s.shipment_ref, s.state, s.courier_awb FROM app.shipment s
        WHERE s.order_id = $1 ORDER BY s.created_at, s.shipment_ref`,
      [fromDisplayId('order', ref)],
    );

  it('makes one shipment for each piece once paid, and says where its parcel goes', async () => {
    const { placed, items } = await paidOrder([1_100, 1_300]);
    const made = await shipmentsOf(placed.order);
    expect(made.map((one) => one['state'])).toEqual(['preparing', 'preparing']);
    const parcel = await commands().parcelOf(items[0]?.piece ?? '');
    expect(parcel).toMatchObject({ order: placed.order, pincode: '560001', isSynthetic: true });
    expect(parcel?.shipment).toMatch(/^shipment_/);
    expect(await commands().parcelOf(toDisplayId('piece', newId('piece')))).toBeNull();
    await commands().startFulfilment({ order: placed.order, ...engine() });
    await commands().startFulfilment({ order: placed.order, ...engine() });
    expect((await commands().state(placed.order))?.state).toBe('fulfilling');
  });

  it('reads the original dispatch day only after payment for a synthetic piece', async () => {
    const { items } = await paidOrder();
    const piece = items[0]?.piece ?? '';
    const promises = originalDispatch(pool);
    expect(await promises.read(piece, clock)).toEqual({ paidAt: clock, dispatchBy: '2026-12-23' });
    expect(await promises.read(piece, new Date(clock.getTime() - 1))).toBeNull();
  });

  it('tells the buyer what the hub did, and moves the parcel on when it is handed over', async () => {
    const { me, placed, items } = await paidOrder();
    const piece = items[0]?.piece ?? '';
    for (const kind of ['QCPassed', 'ItemPacked', 'ItemDispatched'] as const) {
      clock = new Date(clock.getTime() + MINUTE);
      await hubFacts(pool).handle(hubEvent(kind, piece));
    }
    expect((await order().order(me, placed.order)).timeline.map((t) => t.kind)).toEqual(
      expect.arrayContaining(['quality_checked', 'packed', 'handed_to_courier']),
    );
    expect(await shipmentsOf(placed.order)).toEqual([
      expect.objectContaining({ state: 'dispatched', courier_awb: 'SI0000000042' }),
    ]);
    // A piece in no paid order is not Order's.
    await hubFacts(pool).handle(hubEvent('ItemPacked', toDisplayId('piece', newId('piece'))));
  });

  it("delivers on the courier's scan: the order told once, and delivered when its last parcel is", async () => {
    const { me, placed, items } = await paidOrder([1_100, 1_300]);
    await commands().startFulfilment({ order: placed.order, ...engine() });
    const [first, second] = (await shipmentsOf(placed.order)).map((one) =>
      String(one['shipment_ref']),
    );
    clock = new Date(clock.getTime() + MINUTE);
    await consignmentFacts(pool).handle(scan(first ?? '', 'in_transit'));
    clock = new Date(clock.getTime() + MINUTE);
    const delivered = scan(first ?? '', 'delivered');
    await consignmentFacts(pool).handle(delivered);
    // A late transit scan undoes nothing.
    await consignmentFacts(pool).handle(scan(first ?? '', 'in_transit'));
    expect((await order().order(me, placed.order)).state).toBe('fulfilling');
    const told = (await outbox('OrderDelivered')).filter((e) => e.aggregate_id === placed.order);
    expect(told.map((e) => e.payload)).toEqual([
      {
        shipment_ref: first,
        delivered_at: expect.any(String),
        evidence_ref: delivered.event_id,
        piece_refs: [expect.stringMatching(/^piece_/)],
        gross_minor: expect.stringMatching(/^1[13]0000$/),
        tax_minor: '0',
        net_minor: expect.stringMatching(/^1[13]0000$/),
        currency_code: 'INR',
      },
    ]);
    await consignmentFacts(pool).handle(scan(second ?? '', 'delivered'));
    const after = await order().order(me, placed.order);
    expect(after.state).toBe('delivered');
    expect(after.timeline.filter((t) => t.kind === 'delivered')).toHaveLength(2);
    expect(items).toHaveLength(2);
  });

  it('ends a lost parcel without delivering, and lets a failed piece go with its unsent parcel', async () => {
    const { placed, items } = await paidOrder([1_100, 1_300]);
    // Two shipments made in one millisecond have no order: the first piece's is named.
    const first = (await commands().parcelOf(items[0]?.piece ?? ''))?.shipment ?? '';
    await consignmentFacts(pool).handle(scan(first, 'lost'));
    await commands().releaseObject({
      order: placed.order,
      piece: items[1]?.piece ?? '',
      reason: 'ALLOC.QC_FAILED',
      ...engine(),
    });
    expect((await shipmentsOf(placed.order)).map((one) => one['state']).toSorted()).toEqual([
      'cancelled',
      'lost',
    ]);
    expect((await outbox('OrderDelivered')).filter((e) => e.aggregate_id === placed.order)).toEqual(
      [],
    );
  });

  it('closes a delivered order seven days on, unless a return is open, and says so once', async () => {
    const { me, placed } = await paidOrder();
    const [first] = (await shipmentsOf(placed.order)).map((one) => String(one['shipment_ref']));
    await consignmentFacts(pool).handle(scan(first ?? '', 'delivered'));
    await closeOrders(
      pool,
      new Date(clock.getTime() + 6 * 24 * 60 * MINUTE),
      'system:order.close_sweeper',
    );
    expect((await order().order(me, placed.order)).state).toBe('delivered');
    const later = new Date(clock.getTime() + 7 * 24 * 60 * MINUTE + MINUTE);
    await closeOrders(pool, later, 'system:order.close_sweeper');
    await closeOrders(pool, later, 'system:order.close_sweeper');
    expect((await order().order(me, placed.order)).state).toBe('closed');
    expect(await closureBuyer(pool, placed.order, later, true)).toBe(me.actor);
    expect(await closureBuyer(pool, placed.order, clock, true)).toBeNull();
    expect(await closureBuyer(pool, placed.order, later, false)).toBeNull();
    expect(await closureBuyer(pool, toDisplayId('order', newId('order')), later, true)).toBeNull();
    expect(
      (await outbox('OrderClosed')).filter((e) => e.aggregate_id === placed.order),
    ).toHaveLength(1);
  });

  describe('what fault batches AG and AH found', () => {
    it('opens no payment for an order whose hold has ended (AG35)', async () => {
      const { me, placed } = await placedOrder([700]);
      const before = intents.size;
      clock = new Date(clock.getTime() + HOLD);
      expect(await codeOf(order().pay(me, placed.order))).toBe('ORDER.HOLD_ENDED');
      expect(intents.size).toBe(before);
    });

    it('refuses a buyer cancellation of an order not yet paid (AG37)', async () => {
      const { me, placed } = await placedOrder([700]);
      expect(
        await codeOf(
          commands().cancel({
            order: placed.order,
            reason: 'ORDER.CUSTOMER_CANCELLED',
            refundOwed: false,
            ...engine(),
          }),
        ),
      ).toBe('ORDER.NOT_CANCELLABLE');
      expect((await order().order(me, placed.order)).state).toBe('placed');
    });

    it('records no capture of another payment on the order (AG39)', async () => {
      const { me, placed, items } = await placedOrder([700]);
      const { order: paying } = await order().pay(me, placed.order);
      const intent = paying.paymentIntent ?? '';
      const other = toDisplayId('pay', newId('pay'));
      await paymentFacts(pool).handle(captureOf(placed, other, '70000'));
      for (const hold of holdsOf(items.map((i) => i.piece))) {
        await confirmations(pool).handle(confirmedOf(hold.reservation, hold.piece, placed, intent));
      }
      expect((await order().order(me, placed.order)).state).toBe('placed');
      const [row] = await sql(
        'SELECT capture_event_id FROM app.customer_order WHERE order_id = $1',
        [fromDisplayId('order', placed.order)],
      );
      expect(row?.['capture_event_id']).toBeNull();
      await paymentFacts(pool).handle(captureOf(placed, intent, '70000'));
      expect((await order().order(me, placed.order)).state).toBe('paid');
    });

    it('confirms nothing on an order already cancelled, a re-bound piece included (AG40)', async () => {
      const { me, placed, items } = await placedOrder([700]);
      const { order: paying } = await order().pay(me, placed.order);
      const intent = paying.paymentIntent ?? '';
      await commands().paymentFailed({ order: placed.order, ...engine() });
      await commands().cancel({
        order: placed.order,
        reason: 'ORDER.LATE_CAPTURE_REFUND',
        refundOwed: true,
        ...engine(),
      });
      const [hold] = holdsOf(items.map((i) => i.piece));
      const before = await sql('SELECT state FROM app.allocation WHERE order_id = $1', [
        fromDisplayId('order', placed.order),
      ]);
      await confirmations(pool).handle(
        confirmedOf(
          toDisplayId('resv', newId('resv')),
          hold?.piece ?? '',
          placed,
          intent,
          hold?.reservation ?? null,
        ),
      );
      expect(
        await sql('SELECT state FROM app.allocation WHERE order_id = $1', [
          fromDisplayId('order', placed.order),
        ]),
      ).toEqual(before);
      expect((await order().order(me, placed.order)).state).toBe('cancelled');
    });

    it('never moves a parcel back on a late fact, and fails no delivery for it (AH02)', async () => {
      const { placed, items } = await paidOrder();
      const piece = items[0]?.piece ?? '';
      const [first] = (await shipmentsOf(placed.order)).map((one) => String(one['shipment_ref']));
      await consignmentFacts(pool).handle(scan(first ?? '', 'in_transit'));
      clock = new Date(clock.getTime() + MINUTE);
      await hubFacts(pool).handle(hubEvent('ItemDispatched', piece));
      await consignmentFacts(pool).handle(scan(first ?? '', 'handed_over'));
      expect((await shipmentsOf(placed.order)).map((one) => one['state'])).toEqual(['in_transit']);
    });

    it('gives no parcel for a piece let go after its parcel left (AH07)', async () => {
      const { placed, items } = await paidOrder();
      const piece = items[0]?.piece ?? '';
      await hubFacts(pool).handle(hubEvent('ItemDispatched', piece));
      expect(await commands().parcelOf(piece)).not.toBeNull();
      await commands().releaseObject({
        order: placed.order,
        piece,
        reason: 'ALLOC.QC_FAILED',
        ...engine(),
      });
      expect(await commands().parcelOf(piece)).toBeNull();
    });
  });

  describe('returns (F-14, DM-12 §09; 3.12)', () => {
    const staff = () => buyer();
    async function deliveredOrder(prices: number[] = [1_200]) {
      const paid = await paidOrder(prices);
      const parcels = (await shipmentsOf(paid.placed.order)).map((one) =>
        String(one['shipment_ref']),
      );
      for (const parcel of parcels) await consignmentFacts(pool).handle(scan(parcel, 'delivered'));
      return paid;
    }

    it('separates sample returns at request, both queues, decision and receipt', async () => {
      // Change only the disposable permission response, never a stored order or login.
      const otherScope: AccessContract = {
        async evaluate(check) {
          const result = await access.evaluate(check);
          if (result.kind !== 'permit') return result;
          const authority = result.authority;
          return {
            ...result,
            authority: {
              ...authority,
              context: { ...authority.context, isSynthetic: false },
            },
          };
        },
      };
      const other = { ...deps(), access: () => otherScope };
      const { me, placed, items } = await deliveredOrder();
      const input = {
        order: placed.order,
        piece: items[0]?.piece ?? '',
        claim: 'RET.DAMAGED_IN_TRANSIT' as const,
      };
      expect(await codeOf(orderContract(other).requestReturn(me, input))).toBe(
        'ORDER.NOT_RETURNABLE',
      );
      const result = await order().requestReturn(me, input);
      const request = result.returns[0]?.request ?? '';
      const reviewer = staff();
      const hub = staff();
      const decision = { request, approve: true, reasoning: 'Synthetic damage' };
      const receipt = { request, confirmed: true };
      const visible = async (source: OrderDeps, actor: Caller, queue: ReturnQueue) =>
        (await returnQueue(source, actor, queue)).some((item) => item.request === request);
      expect(await visible(other, reviewer, 'to_decide')).toBe(false);
      expect(await visible(deps(), reviewer, 'to_decide')).toBe(true);
      expect(await codeOf(decideReturn(other, reviewer, decision))).toBe('ORDER.UNKNOWN_RETURN');
      expect(await codeOf(receiveReturn(other, hub, receipt))).toBe('ORDER.UNKNOWN_RETURN');
      expect((await decideReturn(deps(), reviewer, decision)).state).toBe('approved');
      expect(await visible(other, hub, 'to_receive')).toBe(false);
      expect(await visible(deps(), hub, 'to_receive')).toBe(true);
      expect(await codeOf(decideReturn(other, reviewer, decision))).toBe('ORDER.UNKNOWN_RETURN');
      expect(await codeOf(receiveReturn(other, hub, receipt))).toBe('ORDER.UNKNOWN_RETURN');
      expect((await receiveReturn(deps(), hub, receipt)).state).toBe('received');
    });

    it('limits sealed notes to test orders and forgets them on decision even during a read', async () => {
      const { me, placed, items } = await deliveredOrder();
      const words = 'Synthetic broken rim';
      const input = {
        order: placed.order,
        piece: items[0]?.piece ?? '',
        claim: 'RET.DAMAGED_IN_TRANSIT' as const,
        note: Personal.of(words),
      };
      const sample = { ...deps(), sampleNotes: true };
      const service = orderContract(sample);
      expect(await codeOf(order().requestReturn(me, input))).toBe('ORDER.BAD_REQUEST');
      expect(await codeOf(service.requestReturn(buyer(), input))).toBe('ORDER.NOT_RETURNABLE');
      expect(
        await codeOf(service.requestReturn(me, { ...input, note: Personal.of('x'.repeat(501)) })),
      ).toBe('ORDER.BAD_REQUEST');
      const after = await service.requestReturn(me, input);
      const request = after.returns[0]?.request ?? '';
      const value = tokenised.at(-1);
      expect(value?.tokenClass).toBe('message_body');
      expect(value?.value).not.toContain(words);
      expect(JSON.stringify([after, await outbox('ReturnRequested')])).not.toContain(words);
      const asked = await returnsDesk().queue(staff(), 'to_decide');
      expect(asked.find((r) => r.request === request)?.hasNote).toBe(true);
      expect(JSON.stringify(asked)).not.toContain(words);
      const reviewer = staff();
      expect(await codeOf(readNote(deps(), reviewer, request))).toBe('ORDER.UNKNOWN_RETURN');
      expect(await codeOf(readNote(sample, reviewer, 'invalid'))).toBe('ORDER.UNKNOWN_RETURN');
      await expect(readNote(sample, reviewer, request)).rejects.toThrow('step_up_required');
      const elevated: AccessContract = {
        async evaluate(check) {
          const decision = await access.evaluate(check);
          if (decision.kind !== 'permit' || check.permission !== 'privacy.token.detokenize')
            return decision;
          return {
            kind: 'permit',
            authority: {
              ...decision.authority,
              elevatedAt: clock,
              elevation: { kind: 'step_up', elevationId: newUuidV7() },
            },
          };
        },
      };
      const opening = {
        ...sample,
        access: () => elevated,
        vault: {
          ...vault,
          detokenise: ({ token }: { token: string }) =>
            Promise.resolve({
              kind: 'value' as const,
              value: Personal.of(held.get(token)?.value ?? ''),
            }),
        },
      };
      permissionsAsked.length = 0;
      expect((await readNote(opening, reviewer, request))?.reveal()).toBe(words);
      expect(permissionsAsked).toEqual(['order.view', 'privacy.token.detokenize']);
      expect(
        await readNote(
          {
            ...opening,
            vault: {
              ...vault,
              detokenise: () => Promise.resolve({ kind: 'withheld_erased' as const }),
            },
          },
          reviewer,
          request,
        ),
      ).toBeNull();
      expect(
        await readNote(
          {
            ...opening,
            vault: {
              ...vault,
              detokenise: async (requested) => {
                await returnsDesk().decide(reviewer, {
                  request,
                  approve: false,
                  reasoning: 'Synthetic decision.',
                });
                return opening.vault.detokenise(requested);
              },
            },
          },
          reviewer,
          request,
        ),
      ).toBeNull();
      expect(
        await sql(
          'SELECT buyer_note_token,buyer_note_key FROM app.return_request WHERE return_request_id=$1',
          [request],
        ),
      ).toEqual([{ buyer_note_key: null, buyer_note_token: null }]);
      expect(await readNote(opening, reviewer, request)).toBeNull();
    });

    it('takes a return of a delivered piece within its seven days, once, and tells everyone', async () => {
      const { me, placed, items } = await deliveredOrder();
      const piece = items[0]?.piece ?? '';
      const after = await order().requestReturn(me, {
        order: placed.order,
        piece,
        claim: 'RET.DAMAGED_IN_TRANSIT',
      });
      expect(after.returns).toEqual([
        expect.objectContaining({ piece, claim: 'RET.DAMAGED_IN_TRANSIT', state: 'requested' }),
      ]);
      expect(after.timeline.map((t) => t.kind)).toContain('return_requested');
      expect(
        (await outbox('ReturnRequested'))
          .filter((e) => e.aggregate_id === placed.order)
          .map((e) => e.payload['claim_reason_code']),
      ).toEqual(['RET.DAMAGED_IN_TRANSIT']);
      expect(
        await codeOf(
          order().requestReturn(me, { order: placed.order, piece, claim: 'RET.MISDESCRIBED' }),
        ),
      ).toBe('ORDER.RETURN_EXISTS');
      expect(
        await codeOf(
          order().requestReturn(buyer(), { order: placed.order, piece, claim: 'RET.MISDESCRIBED' }),
        ),
      ).toBe('ORDER.NOT_RETURNABLE');
      // The open return keeps the order from closing.
      await closeOrders(
        pool,
        new Date(clock.getTime() + 8 * 24 * 60 * MINUTE),
        'system:order.close_sweeper',
      );
      expect((await order().order(me, placed.order)).state).toBe('delivered');
    });

    it('refuses a piece not yet delivered, and one past its seven days', async () => {
      const paid = await paidOrder();
      expect(
        await codeOf(
          order().requestReturn(paid.me, {
            order: paid.placed.order,
            piece: paid.items[0]?.piece ?? '',
            claim: 'RET.MISDESCRIBED',
          }),
        ),
      ).toBe('ORDER.NOT_RETURNABLE');
      const late = await deliveredOrder();
      clock = new Date(clock.getTime() + 7 * 24 * 60 * MINUTE);
      expect(
        await codeOf(
          order().requestReturn(late.me, {
            order: late.placed.order,
            piece: late.items[0]?.piece ?? '',
            claim: 'RET.MISDESCRIBED',
          }),
        ),
      ).toBe('ORDER.RETURN_WINDOW_OVER');
    });

    it('lets a person decline natural variation with reasons, approve transit damage, and receive it', async () => {
      const variation = await deliveredOrder();
      const asked = await order().requestReturn(variation.me, {
        order: variation.placed.order,
        piece: variation.items[0]?.piece ?? '',
        claim: 'RET.NATURAL_VARIATION',
      });
      const request = asked.returns[0]?.request ?? '';
      const returns = returnsDesk();
      expect(
        await codeOf(
          returns.decide(staff(), { request, approve: true, reasoning: 'Looks different' }),
        ),
      ).toBe('ORDER.RETURN_NOT_APPROVABLE');
      expect(
        await codeOf(returns.decide(staff(), { request, approve: false, reasoning: '  ' })),
      ).toBe('ORDER.BAD_REQUEST');
      const declined = await returns.decide(staff(), {
        request,
        approve: false,
        reasoning: 'Each piece is made by hand: the difference is its maker’s (sample reasoning).',
      });
      expect(declined).toMatchObject({
        state: 'declined',
        reasoning: expect.stringMatching(/^Each piece/),
      });
      expect(
        await codeOf(returns.decide(staff(), { request, approve: false, reasoning: 'Again' })),
      ).toBe('ORDER.RETURN_DECIDED');

      const damaged = await deliveredOrder();
      const piece = damaged.items[0]?.piece ?? '';
      const second = await order().requestReturn(damaged.me, {
        order: damaged.placed.order,
        piece,
        claim: 'RET.DAMAGED_IN_TRANSIT',
      });
      const id = second.returns[0]?.request ?? '';
      expect(await codeOf(returns.receive(staff(), { request: id, confirmed: true }))).toBe(
        'ORDER.RETURN_NOT_APPROVED',
      );
      await returns.decide(staff(), {
        request: id,
        approve: true,
        reasoning: 'Photographed cracked (sample).',
      });
      const received = await returns.receive(staff(), { request: id, confirmed: true });
      expect(received).toMatchObject({ state: 'received', outcome: 'claim_confirmed' });
      expect(
        (await outbox('ReturnReceived'))
          .filter((e) => e.aggregate_id === damaged.placed.order)
          .map((e) => [e.payload['inspection_outcome'], e.payload['artisan_paid_in_full']]),
      ).toEqual([['claim_confirmed', true]]);
      expect(
        await sql(
          `SELECT artisan_paid_in_full FROM app.return_request WHERE return_request_id = $1`,
          [id],
        ),
      ).toEqual([{ artisan_paid_in_full: true }]);
      expect(
        (await order().order(damaged.me, damaged.placed.order)).timeline.map((t) => t.kind),
      ).toContain('return_received');
      refused = true;
      await expect(
        returns.decide(staff(), { request: id, approve: true, reasoning: 'Refused caller' }),
      ).rejects.toThrow();
      refused = false;
    });

    it('queues asked returns for a decision and approved ones for the hub, then neither (decision 0103)', async () => {
      const returns = returnsDesk();
      const mine = async (which: ReturnQueue, orders: readonly string[]) =>
        (await returns.queue(staff(), which)).filter((one) => orders.includes(one.order));
      const first = await deliveredOrder();
      const deliveredAt = clock;
      clock = new Date(clock.getTime() + MINUTE);
      const damaged = await order().requestReturn(first.me, {
        order: first.placed.order,
        piece: first.items[0]?.piece ?? '',
        claim: 'RET.DAMAGED_IN_TRANSIT',
      });
      clock = new Date(clock.getTime() + MINUTE);
      const second = await deliveredOrder();
      clock = new Date(clock.getTime() + MINUTE);
      const changed = await order().requestReturn(second.me, {
        order: second.placed.order,
        piece: second.items[0]?.piece ?? '',
        claim: 'RET.CHANGED_MIND',
      });
      const both = [first.placed.order, second.placed.order];

      permissionsAsked.length = 0;
      const asked = await mine('to_decide', both);
      expect(permissionsAsked).toEqual(['order.view']);
      expect(asked.map((one) => [one.order, one.claim, one.approvable, one.state])).toEqual([
        [first.placed.order, 'RET.DAMAGED_IN_TRANSIT', true, 'requested'],
        [second.placed.order, 'RET.CHANGED_MIND', false, 'requested'],
      ]);
      expect(asked[0]).toMatchObject({
        request: damaged.returns[0]?.request,
        piece: first.items[0]?.piece,
        deliveredAt,
        windowEndsAt: new Date(deliveredAt.getTime() + 7 * 24 * 60 * MINUTE),
        isSynthetic: expect.any(Boolean),
      });
      expect(await mine('to_receive', both)).toEqual([]);

      await returns.decide(staff(), {
        request: damaged.returns[0]?.request ?? '',
        approve: true,
        reasoning: 'Photographed cracked (sample).',
      });
      await returns.decide(staff(), {
        request: changed.returns[0]?.request ?? '',
        approve: false,
        reasoning: 'A changed mind is not taken back (sample).',
      });
      expect(await mine('to_decide', both)).toEqual([]);
      permissionsAsked.length = 0;
      expect((await mine('to_receive', both)).map((one) => [one.order, one.state])).toEqual([
        [first.placed.order, 'approved'],
      ]);
      expect(permissionsAsked).toEqual(['hub.intake']);

      await returns.receive(staff(), {
        request: damaged.returns[0]?.request ?? '',
        confirmed: true,
      });
      expect(await mine('to_receive', both)).toEqual([]);

      refused = true;
      expect(await codeOf(returns.queue(staff(), 'to_decide'))).not.toBeNull();
      refused = false;
      expect(await codeOf(returns.queue(staff(), 'everything' as unknown as ReturnQueue))).toBe(
        'ORDER.BAD_REQUEST',
      );
    });
    it('keeps staff order reads scoped, excludes explanations and keeps the reported timeline', async () => {
      const { me, placed, items } = await deliveredOrder();
      const service = { ...deps(), sampleNotes: true };
      const explanation = 'Synthetic private damage note';
      const piece = items[0]?.piece ?? '';
      const result = await orderContract(service).requestReturn(me, {
        order: placed.order,
        piece,
        claim: 'RET.DAMAGED_IN_TRANSIT',
        note: Personal.of(explanation),
      });
      const reason = 'Synthetic decision text';
      await decideReturn(service, staff(), {
        request: result.returns[0]?.request ?? '',
        approve: true,
        reasoning: reason,
      });
      const reader = staff();
      const lookup = { order: placed.order };
      const register = orderRegister(service);
      permissionsAsked.length = 0;
      const page = await register.page(reader, { state: 'delivered' });
      const found = await register.read(reader, lookup);
      expect(permissionsAsked).toEqual(['order.view', 'order.view']);
      expect(page.items.every((item) => item.state === 'delivered')).toBe(true);
      expect(page.items[0]).toMatchObject({
        buyer: me.actor,
        pieces: 1,
        order: placed.order,
        hasPayment: true,
        payableMinor: placed.payableMinor,
      });
      expect(found).toMatchObject({
        buyer: me.actor,
        state: 'delivered',
        lines: placed.lines,
        pieces: 1,
        promise: {
          dispatchBy: placed.promise.dispatchBy,
          deliveryEarliest: placed.promise.deliveryEarliest,
          deliveryLatest: placed.promise.deliveryLatest,
        },
        returns: [{ piece, claim: 'RET.DAMAGED_IN_TRANSIT', state: 'approved' }],
      });
      expect(found.timeline).toEqual(
        result.timeline.map((entry) => ({ ...entry, occurredAt: entry.occurredAt.toISOString() })),
      );
      expect(JSON.stringify([found, page])).not.toContain(explanation);
      expect(JSON.stringify([found, page])).not.toContain(reason);
      expect(found.promise).not.toHaveProperty('displayedText');
      const separated: AccessContract = {
        evaluate: async (req) => {
          const reply = await access.evaluate(req);
          if (reply.kind !== 'permit') return reply;
          const { authority } = reply;
          return {
            kind: 'permit',
            authority: { ...authority, context: { ...authority.context, isSynthetic: false } },
          };
        },
      };
      const other = orderRegister({ ...service, access: () => separated });
      expect(await other.page(reader, {})).toEqual({ items: [], next: null });
      await expect(other.read(reader, lookup)).rejects.toMatchObject({
        code: 'ORDER.UNKNOWN_ORDER',
      });
      await expect(
        register.read({ ...reader, onBehalfOf: me.actor }, lookup),
      ).rejects.toMatchObject({ code: 'ORDER.UNKNOWN_ORDER' });
      await expect(register.page(reader, { before: 'invalid' })).rejects.toMatchObject({
        code: 'ORDER.BAD_REQUEST',
      });
      refused = true;
      await expect(register.read(reader, lookup)).rejects.toThrow();
      await expect(register.page(reader, {})).rejects.toThrow();
    });
    it('reads a linked payment only on demand, checks every link and never queries the gateway', async () => {
      const { me, placed } = await placedOrder([1400]);
      const lookup = { order: placed.order };
      const reviewer = staff();
      const register = orderRegister(deps());
      expect((await register.read(reviewer, lookup)).payment).toEqual({ kind: 'not_linked' });
      const paying = await order().pay(me, placed.order);
      const ref = paying.order.paymentIntent ?? '';
      const item = intents.get(ref);
      if (!item) throw Error('No test intent');
      const captured = {
        ...item,
        state: 'partly_refunded' as const,
        capturedMinor: item.amountMinor,
        capturedAt: clock,
        refundedMinor: 100n,
      };
      const visited: string[] = [];
      const reader = (reply: PaymentIntentView | null | Error) =>
        orderRegister({
          ...deps(),
          payments: () => ({
            ...payments,
            view: async (intent) => {
              visited.push(intent);
              if (reply instanceof Error) throw reply;
              return Promise.resolve(reply);
            },
            status: () => Promise.reject(Error('No gateway request')),
          }),
        });
      const bank = reader(captured);
      await bank.page(reviewer, {});
      expect(visited).toEqual([]);
      expect((await bank.read(reviewer, lookup)).payment).toEqual({
        kind: 'recorded',
        intent: ref,
        state: 'partly_refunded',
        capturedMinor: '140000',
        refundedMinor: '100',
        capturedAt: clock.toISOString(),
        gateway: 'stand_in',
      });
      expect(visited).toEqual([ref]);
      for (const mismatch of [
        null,
        Error('Synthetic outage'),
        { ...captured, isSynthetic: false },
        { ...captured, intent: toDisplayId('pay', newId('pay')) },
        { ...captured, order: toDisplayId('order', newId('order')) },
        { ...captured, amountMinor: 1n },
      ]) {
        expect((await reader(mismatch).read(reviewer, lookup)).payment).toEqual({
          kind: 'unavailable',
        });
      }
    });
    it('orders exact ties consistently for the buyer and staff, including late reports', async () => {
      const { me, placed } = await placedOrder([1500]);
      const id = fromDisplayId('order', placed.order);
      // Deliberately identical PostgreSQL timestamps. Two reports arrive
      // in the same write and a third has an earlier recording time.
      const when = new Date(clock.getTime() + MINUTE);
      await sql(
        `INSERT INTO app.timeline_entry
           (timeline_entry_id,order_id,entry_kind,source,timeline_source_confidence,
            location_granularity,occurred_at,source_event_id,recorded_at)
         VALUES
           ($1,$2,'quality_checked','hub','reported','none',$3,$4,$3),
           ($5,$2,'packed','hub','reported','none',$3,$6,$3),
           ($7,$2,'arrived_at_hub','hub','reported','none',$3,$8,$3::timestamptz - interval '1 microsecond')`,
        [newUuidV7(), id, when, newUuidV7(), newUuidV7(), newUuidV7(), newUuidV7(), newUuidV7()],
      );
      const view = await orderRegister(deps()).read(staff(), { order: placed.order });
      const buyerView = await order().order(me, placed.order);
      const expected = [
        'order_placed',
        'expected_delivery',
        'arrived_at_hub',
        'quality_checked',
        'packed',
      ];
      expect(view.timeline.map((t) => t.kind)).toEqual(expected);
      expect(buyerView.timeline.map((t) => t.kind)).toEqual(expected);
    });
    it('uses the last visible record even across identical placement times', async () => {
      const reader = staff();
      const register = orderRegister(deps());
      const group: string[] = [];
      const base = clock;
      for (let i = 0; i < 21; i++) {
        clock = base;
        group.push((await placedOrder([1500])).placed.order);
      }
      expect(new Set(group).size).toBe(21);
      const page = await register.page(reader, { state: 'placed' });
      expect(page.items).toHaveLength(20);
      const expected = group.toSorted().reverse();
      expect(page.items.map((r) => r.order)).toEqual(expected.slice(0, 20));
      const before = page.next;
      if (!before) throw Error('Missing page');
      expect(before).toBe(expected[19]);
      const rest = await register.page(reader, { state: 'placed', before });
      expect(rest.items[0]?.order).toBe(expected[20]);
      expect(
        rest.items.every(
          (r) => r.state === 'placed' && !page.items.some((p) => p.order === r.order),
        ),
      ).toBe(true);
    }, 120000);
  });
});
