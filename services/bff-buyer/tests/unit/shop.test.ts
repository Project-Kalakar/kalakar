import { describe, expect, it } from '@jest/globals';
import type {
  BffRequest,
  BffResponse,
  BrowserRequest,
  CallerIdentity,
  CartView,
  OrderContract,
  OrderView,
  PaymentIntentView,
} from '@kalakar/contracts';
import { buyerBag, buyerOrder, buyerPaying } from '@kalakar/contracts/buyer';
import { Personal } from '@kalakar/privacy';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { Sources } from '../../src/compose.js';
import { buyerShopRoutes, paymentShown } from '../../src/shop.js';

// Order is played; every piece, price, pincode and address is invented (plan §B14).
const SITE = 'http://localhost:3100';
const coded = (code: string) => Object.assign(new Error(code), { code });
const ref = <P extends 'listing' | 'piece' | 'order'>(prefix: P) =>
  toDisplayId(prefix, newId(prefix));

const BUYER: CallerIdentity = {
  actor: 'user_0' + 'A'.repeat(25),
  onBehalfOf: null,
  sessionId: '019fb970-b840-7000-8000-000000000123',
  accountKind: 'buyer',
};
const STAFF: CallerIdentity = { ...BUYER, accountKind: 'staff' };
const browser = (over: Partial<BrowserRequest> = {}): BrowserRequest => ({
  cookie: undefined,
  host: 'localhost:3100',
  origin: SITE,
  fetchSite: 'same-origin',
  adminRequest: false,
  ip: null,
  userAgent: null,
  ...over,
});
const request = (
  method: string,
  path: string,
  given: {
    query?: Record<string, string>;
    body?: unknown;
    browser?: Partial<BrowserRequest>;
    caller?: CallerIdentity | null;
  } = {},
): BffRequest => ({
  method,
  path,
  query: given.query ?? {},
  body: given.body,
  caller: given.caller === undefined ? BUYER : given.caller,
  browser: browser(given.browser),
  correlationId: 'req_0' + 'B'.repeat(25),
});
const codeOf = (response: BffResponse) => (response.body as { code?: string } | undefined)?.code;

const LISTING = ref('listing');
const PIECE = ref('piece');
const HELD = new Date('2026-12-17T06:15:00Z');
const CART: CartView = {
  cart: newUuidV7(),
  lines: [{ piece: PIECE, listing: LISTING, reservation: newUuidV7(), heldUntil: HELD }],
};
const ORDER_REF = ref('order');
const PLACED: OrderView = {
  order: ORDER_REF,
  state: 'placed',
  placedAt: new Date('2026-12-17T06:00:00Z'),
  payableMinor: '150000',
  lines: [{ lineNo: 1, piece: PIECE, listing: LISTING, unitPriceMinor: '150000' }],
  promise: {
    dispatchBy: '2026-12-23',
    deliveryEarliest: '2026-12-25',
    deliveryLatest: '2026-12-28',
    displayedText: 'Dispatched by Wednesday 23 December.',
  },
  timeline: [
    {
      kind: 'order_placed',
      confidence: 'confirmed',
      occurredAt: new Date('2026-12-17T06:00:00Z'),
      expectedOn: null,
    },
  ],
  cancelReason: null,
  paymentIntent: null,
  returns: [],
  isSynthetic: true,
};
const PAY_REF = toDisplayId('pay', newId('pay'));
const PAYING: PaymentIntentView = {
  intent: PAY_REF,
  order: ORDER_REF,
  state: 'failed',
  failureClass: 'insufficient_funds',
  amountMinor: 150_000n,
  capturedMinor: 0n,
  refundedMinor: 0n,
  gateway: 'stand_in',
  createdAt: new Date('2026-12-17T06:00:00Z'),
  capturedAt: null,
  isSynthetic: true,
};

function shop(over: Partial<OrderContract> = {}, includeSynthetic = true) {
  const calls: string[] = [];
  const order: OrderContract = {
    saveAddress: (caller, input) => {
      calls.push(
        `save ${caller.actor} ${input.name.reveal()} ${input.pincode} ${String(input.line2)}`,
      );
      return Promise.resolve({
        address: '019fb970-b840-7000-8000-0000000000aa',
        pincode: input.pincode,
        label: input.label ?? null,
        stateCode: input.stateCode,
        createdAt: HELD,
        words: {
          name: input.name,
          line1: input.line1,
          line2: input.line2,
          city: input.city,
          phone: input.phone,
        },
      });
    },
    addresses: () => Promise.resolve([]),
    retireAddress: (_caller, address) => {
      calls.push(`retire ${address}`);
      return Promise.resolve();
    },
    cart: (caller) => {
      calls.push(`cart ${caller.actor} ${caller.sessionId}`);
      return Promise.resolve(CART);
    },
    addToCart: (_caller, listing) => {
      calls.push(`add ${listing}`);
      return Promise.resolve(CART);
    },
    removeFromCart: (_caller, piece) => {
      calls.push(`remove ${piece}`);
      return Promise.resolve({ cart: CART.cart, lines: [] });
    },
    mergeGuestCart: (_caller, input) => {
      calls.push(`merge ${input.guestCart} ${input.listings.join(',')}`);
      return Promise.resolve(CART);
    },
    guestAdd: (input) => {
      calls.push(
        `guest-add ${String(input.guestCart)} ${input.listing} ${String(input.isSynthetic)}`,
      );
      return Promise.resolve({
        guestCart: '019fb970-b840-7000-8000-0000000000bb',
        piece: PIECE,
        listing: input.listing,
        reservation: newUuidV7(),
        heldUntil: HELD,
      });
    },
    guestRemove: (input) => {
      calls.push(`guest-remove ${input.guestCart} ${input.piece}`);
      return Promise.resolve();
    },
    guestCart: (id, listings, view) => {
      calls.push(`guest-cart ${id} ${listings.join(',')} ${String(view.isSynthetic)}`);
      return Promise.resolve({ cart: id, lines: CART.lines });
    },
    placeOrder: (_caller, input) => {
      calls.push(`place ${input.address}`);
      return Promise.resolve(PLACED);
    },
    orders: () => Promise.resolve([PLACED]),
    order: (_caller, one) => {
      calls.push(`order ${one}`);
      return Promise.resolve(PLACED);
    },
    quote: (input) => {
      calls.push(`quote ${input.pincode} ${input.listings.join(',')} ${String(input.isSynthetic)}`);
      return Promise.resolve({ outcome: 'unserviceable' });
    },
    pay: (_caller, one) => {
      calls.push(`pay ${one}`);
      return Promise.resolve({
        order: { ...PLACED, paymentIntent: PAY_REF },
        url: 'http://localhost:3100/api/buyer/pay/stand-in?order=order_Sample00000001',
      });
    },
    abandonPayment: (_caller, one) => {
      calls.push(`abandon ${one}`);
      return Promise.resolve({ ...PLACED, paymentIntent: PAY_REF });
    },
    requestReturn: (_caller, input) => {
      calls.push(`return ${input.order} ${input.piece} ${input.claim}`);
      return Promise.resolve({
        ...PLACED,
        state: 'delivered',
        returns: [
          {
            request: '019fb970-b840-7000-8000-0000000000cc',
            piece: input.piece,
            claim: input.claim,
            state: 'requested',
            requestedAt: HELD,
            decidedAt: null,
            reasoning: null,
            receivedAt: null,
            outcome: null,
          },
        ],
      });
    },
    ...over,
  };
  const none = () => Promise.resolve([]);
  const sources: Sources = {
    confidence: () => ({ read: () => Promise.resolve('moderate' as const) }),
    catalogue: () => ({
      resolveSlug: () => Promise.resolve(null),
      crafts: none,
      categories: none,
      collections: none,
      listings: none,
    }),
    pieces: () => ({ pieces: none }),
    artisans: () => ({ makers: none }),
    media: () => ({ pictures: none, picture: () => Promise.resolve(null) }),
    provenance: () => ({
      verify: () => Promise.resolve(null),
      wellFormed: () => true,
      registrationsOfCraft: none,
    }),
    search: () => ({ searchListings: none }),
  };
  const routes = buyerShopRoutes({
    order: () => order,
    payments: () => ({
      view: (intent) => Promise.resolve(intent === PAY_REF ? PAYING : null),
    }),
    sources,
    view: { includeSynthetic },
    siteOrigin: SITE,
  });
  return { routes, calls };
}

describe("the buyer site's shop routes (decision 0096)", () => {
  it('owns the shop paths only, and lets a guest reach only the guest bag and the pincode check', () => {
    const { routes } = shop();
    const owned = [
      ['GET', '/shop/bag'],
      ['POST', '/shop/bag/add'],
      ['POST', '/shop/bag/remove'],
      ['POST', '/shop/bag/merge'],
      ['GET', '/shop/guest-bag'],
      ['POST', '/shop/guest-bag/add'],
      ['POST', '/shop/guest-bag/remove'],
      ['GET', '/shop/quote'],
      ['GET', '/shop/addresses'],
      ['POST', '/shop/addresses'],
      ['POST', '/shop/addresses/remove'],
      ['POST', '/shop/checkout'],
      ['GET', '/shop/orders'],
      ['GET', '/shop/order'],
    ] as const;
    for (const [method, path] of owned) expect(routes.owns(method, path)).toBe(true);
    expect(owned.filter(([method, path]) => routes.isPublic(method, path))).toEqual([
      ['GET', '/shop/guest-bag'],
      ['POST', '/shop/guest-bag/add'],
      ['POST', '/shop/guest-bag/remove'],
      ['GET', '/shop/quote'],
    ]);
    for (const [method, path] of [
      ['GET', '/bag'],
      ['DELETE', '/shop/bag'],
      ['GET', '/shop/bag/add'],
      ['GET', '/shop'],
      ['GET', '/shopping/bag'],
    ] as const) {
      expect(routes.owns(method, path)).toBe(false);
    }
  });

  it("gives a buyer their bag with each hold's end, and asks Order as that buyer", async () => {
    const { routes, calls } = shop();
    const response = await routes.handle(request('GET', '/shop/bag'));
    expect(response.status).toBe(200);
    expect(response.headers?.['cache-control']).toBe('no-store');
    expect(buyerBag.parse(response.body)).toEqual({
      guestCart: null,
      lines: [{ piece: PIECE, listing: LISTING, card: null, heldUntil: HELD.toISOString() }],
    });
    expect(calls).toEqual([`cart ${BUYER.actor} ${String(BUYER.sessionId)}`]);
  });

  it('refuses a buyer route to a guest, to staff and to a session-less caller', async () => {
    for (const caller of [null, STAFF, { ...BUYER, sessionId: null }]) {
      const { routes, calls } = shop();
      const response = await routes.handle(request('GET', '/shop/bag', { caller }));
      expect(response.status).toBe(401);
      expect(codeOf(response)).toBe('AUTH.SESSION_OVER');
      expect(calls).toEqual([]);
    }
  });

  it('takes a change from the site itself only, the guest’s included', async () => {
    for (const given of [{ origin: 'http://elsewhere.test' }, { fetchSite: 'cross-site' }]) {
      for (const path of ['/shop/bag/add', '/shop/guest-bag/add']) {
        const { routes, calls } = shop();
        const response = await routes.handle(
          request('POST', path, { body: { listing: LISTING, guestCart: null }, browser: given }),
        );
        expect(response.status).toBe(403);
        expect(codeOf(response)).toBe('BUYER.ORIGIN');
        expect(calls).toEqual([]);
      }
    }
  });

  it('refuses a body or a query of another shape before Order is asked', async () => {
    const cases: [string, string, { body?: unknown; query?: Record<string, string> }][] = [
      ['POST', '/shop/bag/add', { body: { listing: 'listing_x' } }],
      ['POST', '/shop/bag/add', { body: { listing: LISTING, extra: 1 } }],
      ['POST', '/shop/bag/remove', { body: {} }],
      ['POST', '/shop/guest-bag/add', { body: { guestCart: 'not-a-uuid', listing: LISTING } }],
      ['GET', '/shop/quote', { query: { pincode: '056003', listings: LISTING } }],
      ['GET', '/shop/quote', { query: { pincode: '560038' } }],
      ['GET', '/shop/quote', { query: { pincode: '560038', listings: `${LISTING},${LISTING}` } }],
      ['GET', '/shop/guest-bag', { query: { listings: LISTING } }],
      [
        'GET',
        '/shop/quote',
        {
          query: {
            pincode: '560038',
            listings: Array.from({ length: 21 }, () => ref('listing')).join(','),
          },
        },
      ],
      ['POST', '/shop/addresses', { body: { name: 'Sample' } }],
      [
        'POST',
        '/shop/addresses',
        {
          body: {
            name: 'Sample Buyer',
            line1: 'Sample line',
            line2: null,
            city: 'Sample city',
            phone: '12345',
            pincode: '560038',
            stateCode: '29',
          },
        },
      ],
      ['POST', '/shop/checkout', { body: { address: 'one' } }],
      ['GET', '/shop/order', { query: { order: 'KLK-26-4471' } }],
    ];
    for (const [method, path, given] of cases) {
      const { routes, calls } = shop();
      const response = await routes.handle(request(method, path, given));
      expect([path, response.status]).toEqual([path, 400]);
      expect(calls).toEqual([]);
    }
  });

  it("holds a guest's piece in a new guest bag, and lists a guest bag the browser names", async () => {
    const { routes, calls } = shop();
    const added = await routes.handle(
      request('POST', '/shop/guest-bag/add', {
        caller: null,
        body: { guestCart: null, listing: LISTING },
      }),
    );
    expect(added.body).toEqual({
      guestCart: '019fb970-b840-7000-8000-0000000000bb',
      piece: PIECE,
      listing: LISTING,
      heldUntil: HELD.toISOString(),
    });
    const id = '019fb970-b840-7000-8000-0000000000bb';
    const listed = await routes.handle(
      request('GET', '/shop/guest-bag', { caller: null, query: { cart: id, listings: LISTING } }),
    );
    expect(buyerBag.parse(listed.body).guestCart).toBe(id);
    const removed = await routes.handle(
      request('POST', '/shop/guest-bag/remove', {
        caller: null,
        body: { guestCart: id, piece: PIECE },
      }),
    );
    expect(removed.status).toBe(204);
    expect(calls).toEqual([
      `guest-add null ${LISTING} true`,
      `guest-cart ${id} ${LISTING} true`,
      `guest-remove ${id} ${PIECE}`,
    ]);
  });

  it('asks for a real view only where the site shows no test accounts', async () => {
    const { routes, calls } = shop({}, false);
    await routes.handle(
      request('GET', '/shop/quote', {
        caller: null,
        query: { pincode: '560038', listings: LISTING },
      }),
    );
    await routes.handle(
      request('POST', '/shop/guest-bag/add', {
        caller: null,
        body: { guestCart: null, listing: LISTING },
      }),
    );
    expect(calls).toEqual([`quote 560038 ${LISTING} false`, `guest-add null ${LISTING} false`]);
  });

  it('merges the guest bag the browser names into the buyer’s, once signed in', async () => {
    const { routes, calls } = shop();
    const id = '019fb970-b840-7000-8000-0000000000bb';
    const response = await routes.handle(
      request('POST', '/shop/bag/merge', { body: { guestCart: id, listings: [LISTING] } }),
    );
    expect(response.status).toBe(200);
    expect(calls).toEqual([`merge ${id} ${LISTING}`]);
  });

  it('keeps an address’s words as personal values, an empty second line as none', async () => {
    const { routes, calls } = shop();
    const response = await routes.handle(
      request('POST', '/shop/addresses', {
        body: {
          name: 'Sample Buyer',
          label: 'Office',
          line1: 'Sample line',
          line2: '',
          city: 'Sample city',
          phone: '9000000000',
          pincode: '560038',
          stateCode: '29',
        },
      }),
    );
    expect(response.body).toEqual({
      address: '019fb970-b840-7000-8000-0000000000aa',
      label: 'Office',
      pincode: '560038',
      stateCode: '29',
      createdAt: HELD.toISOString(),
      words: {
        name: 'Sample Buyer',
        line1: 'Sample line',
        line2: null,
        city: 'Sample city',
        phone: '9000000000',
      },
    });
    expect(calls).toEqual([`save ${BUYER.actor} Sample Buyer 560038 null`]);
  });

  it("gives the buyer their saved addresses' words, and none where the vault gave none (0101)", async () => {
    const at = (n: number) => `019fb970-b840-7000-8000-0000000000a${String(n)}`;
    const { routes } = shop({
      addresses: () =>
        Promise.resolve([
          {
            address: at(1),
            pincode: '110001',
            stateCode: '07',
            createdAt: HELD,
            words: {
              name: Personal.of('Sample One'),
              line1: Personal.of('Line one'),
              line2: Personal.of('Line two'),
              city: Personal.of('Sample city'),
              phone: Personal.of('9000000001'),
            },
          },
          { address: at(2), pincode: '560038', stateCode: '29', createdAt: HELD, words: null },
        ]),
    });
    const response = await routes.handle(request('GET', '/shop/addresses'));
    expect(response.headers?.['cache-control']).toBe('no-store');
    expect(response.body).toEqual([
      {
        address: at(1),
        label: null,
        pincode: '110001',
        stateCode: '07',
        createdAt: HELD.toISOString(),
        words: {
          name: 'Sample One',
          line1: 'Line one',
          line2: 'Line two',
          city: 'Sample city',
          phone: '9000000001',
        },
      },
      {
        address: at(2),
        label: null,
        pincode: '560038',
        stateCode: '29',
        createdAt: HELD.toISOString(),
        words: null,
      },
    ]);
  });

  it('places the order at the address chosen, and gives it as the buyer reads it', async () => {
    const { routes, calls } = shop();
    const address = '019fb970-b840-7000-8000-0000000000aa';
    const response = await routes.handle(request('POST', '/shop/checkout', { body: { address } }));
    expect(buyerOrder.parse(response.body)).toEqual({
      sampleNotes: true,
      order: ORDER_REF,
      state: 'placed',
      placedAt: '2026-12-17T06:00:00.000Z',
      totalMinor: '150000',
      lines: [{ lineNo: 1, piece: PIECE, listing: LISTING, priceMinor: '150000', card: null }],
      promise: {
        dispatchBy: '2026-12-23',
        deliveryEarliest: '2026-12-25',
        deliveryLatest: '2026-12-28',
        text: 'Dispatched by Wednesday 23 December.',
      },
      timeline: [
        {
          kind: 'order_placed',
          confidence: 'confirmed',
          occurredAt: '2026-12-17T06:00:00.000Z',
          expectedOn: null,
        },
      ],
      cancelReason: null,
      payment: { state: 'none', failure: null, refundedMinor: '0' },
      returns: [],
      isSample: true,
    });
    const one = await routes.handle(request('GET', '/shop/order', { query: { order: ORDER_REF } }));
    expect(buyerOrder.parse(one.body).order).toBe(ORDER_REF);
    expect(calls).toEqual([`place ${address}`, `order ${ORDER_REF}`]);
  });

  it('names each refusal a buyer can cause, and lets anything else be a fault', async () => {
    const named: [string, number, string][] = [
      ['ORDER.NOT_AVAILABLE', 409, 'ORDER.NOT_AVAILABLE'],
      ['ORDER.NOT_LISTED', 404, 'ORDER.NOT_LISTED'],
      ['ORDER.TOO_MANY', 409, 'ORDER.TOO_MANY'],
      ['ORDER.UNSERVICEABLE', 409, 'ORDER.UNSERVICEABLE'],
      ['ORDER.CART_CHANGED', 409, 'ORDER.CART_CHANGED'],
      ['ORDER.EMPTY_CART', 409, 'ORDER.EMPTY_CART'],
      ['ORDER.NO_PRICE', 409, 'ORDER.NO_PRICE'],
      ['ORDER.UNKNOWN_ADDRESS', 404, 'ORDER.UNKNOWN_ADDRESS'],
      ['PROMISE.NO_SYNC', 409, 'ORDER.NOT_PROMISABLE'],
      ['PROMISE.NO_DEPARTURE', 409, 'ORDER.NOT_PROMISABLE'],
      ['AUTH.SESSION_OVER', 401, 'AUTH.SESSION_OVER'],
    ];
    const address = '019fb970-b840-7000-8000-0000000000aa';
    for (const [thrown, status, code] of named) {
      const { routes } = shop({ placeOrder: () => Promise.reject(coded(thrown)) });
      const response = await routes.handle(
        request('POST', '/shop/checkout', { body: { address } }),
      );
      expect([thrown, response.status, codeOf(response)]).toEqual([thrown, status, code]);
    }
    const { routes } = shop({ placeOrder: () => Promise.reject(coded('ORDER.BAD_REQUEST')) });
    await expect(
      routes.handle(request('POST', '/shop/checkout', { body: { address } })),
    ).rejects.toMatchObject({ code: 'ORDER.BAD_REQUEST' });
  });
});

describe('paying (decision 0097)', () => {
  it('shows a payment still being made as paying, never as failed (AG51)', () => {
    for (const state of ['created', 'pending'] as const) {
      expect(paymentShown({ ...PAYING, state, failureClass: null })).toEqual({
        state: 'paying',
        failure: null,
        refundedMinor: '0',
      });
    }
    expect(paymentShown({ ...PAYING, state: 'captured', failureClass: null }).state).toBe('paid');
  });

  it('begins payment for the buyer’s order and sends the browser to the gateway’s page', async () => {
    const { routes, calls } = shop();
    const answer = await routes.handle(
      request('POST', '/shop/pay', { body: { order: ORDER_REF } }),
    );
    expect(answer.status).toBe(200);
    const body = buyerPaying.parse(answer.body);
    expect(body.url).toMatch(/\/api\/buyer\/pay\/stand-in\?order=/);
    expect(body.order.payment).toEqual({
      state: 'failed',
      failure: 'insufficient',
      refundedMinor: '0',
    });
    expect(calls).toContain(`pay ${ORDER_REF}`);
    expect(routes.isPublic('POST', '/shop/pay')).toBe(false);
  });

  it('shows an order with no payment begun as none, and words the refusals', async () => {
    const shown = await shop().routes.handle(
      request('GET', '/shop/order', { query: { order: ORDER_REF } }),
    );
    expect(buyerOrder.parse(shown.body).payment).toEqual({
      state: 'none',
      failure: null,
      refundedMinor: '0',
    });
    for (const [code, status] of [
      ['ORDER.HOLD_ENDED', 409],
      ['ORDER.NOT_PAYABLE', 409],
      ['ORDER.PAYMENT_UNAVAILABLE', 503],
      ['ORDER.STILL_PAYING', 409],
    ] as const) {
      const { routes } = shop({ pay: () => Promise.reject(coded(code)) });
      const answer = await routes.handle(
        request('POST', '/shop/pay', { body: { order: ORDER_REF } }),
      );
      expect([answer.status, codeOf(answer)]).toEqual([status, code]);
    }
  });

  it('lets the buyer walk away from the window, and refuses another site’s request to', async () => {
    const { routes, calls } = shop();
    const answer = await routes.handle(
      request('POST', '/shop/pay/abandon', { body: { order: ORDER_REF } }),
    );
    expect(answer.status).toBe(200);
    expect(calls).toContain(`abandon ${ORDER_REF}`);
    const foreign = await routes.handle(
      request('POST', '/shop/pay/abandon', {
        body: { order: ORDER_REF },
        browser: { origin: 'https://elsewhere.invalid', fetchSite: 'cross-site' },
      }),
    );
    expect(foreign.status).toBe(403);
  });
});

describe('a return (F-14; 3.29)', () => {
  it('passes a trimmed note as personal text without echoing it and hides the field in production', async () => {
    let words: string | undefined;
    const { routes } = shop({
      requestReturn: (_caller, input) => {
        words = input.note?.reveal();
        return Promise.resolve(PLACED);
      },
    });
    const answer = await routes.handle(
      request('POST', '/shop/return', {
        body: {
          order: ORDER_REF,
          piece: PIECE,
          claim: 'RET.MISDESCRIBED',
          note: '  Synthetic chip  ',
        },
      }),
    );
    expect(words).toBe('Synthetic chip');
    expect(JSON.stringify(answer.body)).not.toContain('Synthetic chip');
    const live = await shop({}, false).routes.handle(
      request('POST', '/shop/checkout', {
        body: { address: '019fb970-b840-7000-8000-0000000000aa' },
      }),
    );
    expect(buyerOrder.parse(live.body).sampleNotes).toBe(false);
  });

  it('asks Order for the buyer, and shows what they asked', async () => {
    const { routes, calls } = shop();
    const answer = await routes.handle(
      request('POST', '/shop/return', {
        body: { order: ORDER_REF, piece: PIECE, claim: 'RET.DAMAGED_IN_TRANSIT' },
      }),
    );
    expect(answer.status).toBe(200);
    expect(buyerOrder.parse(answer.body).returns).toEqual([
      expect.objectContaining({
        piece: PIECE,
        claim: 'RET.DAMAGED_IN_TRANSIT',
        state: 'requested',
      }),
    ]);
    expect(calls).toContain(`return ${ORDER_REF} ${PIECE} RET.DAMAGED_IN_TRANSIT`);
    const odd = await routes.handle(
      request('POST', '/shop/return', {
        body: { order: ORDER_REF, piece: PIECE, claim: 'RET.OTHER' },
      }),
    );
    expect(odd.status).toBe(400);
    for (const code of [
      'ORDER.NOT_RETURNABLE',
      'ORDER.RETURN_WINDOW_OVER',
      'ORDER.RETURN_EXISTS',
    ]) {
      const refused = shop({ requestReturn: () => Promise.reject(coded(code)) });
      const said = await refused.routes.handle(
        request('POST', '/shop/return', {
          body: { order: ORDER_REF, piece: PIECE, claim: 'RET.MISDESCRIBED' },
        }),
      );
      expect([said.status, codeOf(said)]).toEqual([409, code]);
    }
  });
});
