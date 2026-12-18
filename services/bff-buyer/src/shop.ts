import type {
  AddressView,
  BffRequest,
  BffResponse,
  CartView,
  OrderContract,
  OrderView,
  PaymentIntentView,
  PaymentIntentsContract,
  PublicListing,
  PublicView,
} from '@kalakar/contracts';
import {
  BUYER_BAG_MOST,
  BUYER_SHOP_PATH,
  buyerAddress,
  buyerBag,
  buyerOrder,
  buyerPaying,
  buyerQuote,
  buyerShopInput,
  buyerShopQuery,
  type BuyerCard,
  type BuyerShopProblem,
} from '@kalakar/contracts/buyer';
import { Personal } from '@kalakar/privacy';
import { Reader, type Sources } from './compose.js';

/** Every refusal a buyer can cause, and how the page is told: the code names it, the page words it. */
const PROBLEMS: Readonly<
  Record<string, { readonly status: number; readonly code: BuyerShopProblem }>
> = {
  'ORDER.BAD_ADDRESS': { status: 400, code: 'ORDER.BAD_ADDRESS' },
  'ORDER.BAD_PINCODE': { status: 400, code: 'ORDER.BAD_PINCODE' },
  'ORDER.UNKNOWN_ADDRESS': { status: 404, code: 'ORDER.UNKNOWN_ADDRESS' },
  'ORDER.NOT_LISTED': { status: 404, code: 'ORDER.NOT_LISTED' },
  'ORDER.NOT_AVAILABLE': { status: 409, code: 'ORDER.NOT_AVAILABLE' },
  'ORDER.EMPTY_CART': { status: 409, code: 'ORDER.EMPTY_CART' },
  'ORDER.TOO_MANY': { status: 409, code: 'ORDER.TOO_MANY' },
  'ORDER.NO_PRICE': { status: 409, code: 'ORDER.NO_PRICE' },
  'ORDER.UNSERVICEABLE': { status: 409, code: 'ORDER.UNSERVICEABLE' },
  'ORDER.CART_CHANGED': { status: 409, code: 'ORDER.CART_CHANGED' },
  'ORDER.UNKNOWN_ORDER': { status: 404, code: 'ORDER.UNKNOWN_ORDER' },
  // ENG-04 could not promise at checkout: no pincode master, or no departure planned yet.
  'PROMISE.NO_SYNC': { status: 409, code: 'ORDER.NOT_PROMISABLE' },
  'PROMISE.NO_DEPARTURE': { status: 409, code: 'ORDER.NOT_PROMISABLE' },
  'PROMISE.NOT_PROMISABLE': { status: 409, code: 'ORDER.NOT_PROMISABLE' },
  'ORDER.HOLD_ENDED': { status: 409, code: 'ORDER.HOLD_ENDED' },
  'ORDER.NOT_PAYABLE': { status: 409, code: 'ORDER.NOT_PAYABLE' },
  'ORDER.PAYMENT_UNAVAILABLE': { status: 503, code: 'ORDER.PAYMENT_UNAVAILABLE' },
  'ORDER.STILL_PAYING': { status: 409, code: 'ORDER.STILL_PAYING' },
  'ORDER.NOT_RETURNABLE': { status: 409, code: 'ORDER.NOT_RETURNABLE' },
  'ORDER.RETURN_WINDOW_OVER': { status: 409, code: 'ORDER.RETURN_WINDOW_OVER' },
  'ORDER.RETURN_EXISTS': { status: 409, code: 'ORDER.RETURN_EXISTS' },
  'AUTH.SESSION_OVER': { status: 401, code: 'AUTH.SESSION_OVER' },
};

const FAILURES = {
  user_abandoned: 'abandoned',
  user_declined: 'declined',
  insufficient_funds: 'insufficient',
  gateway_timeout: 'gateway',
  gateway_error: 'gateway',
  fraud_blocked: 'fraud',
} as const;

/** A payment as the buyer is told it (decision 0097): never the gateway's words. */
export function paymentShown(intent: PaymentIntentView | null) {
  if (intent === null) return { state: 'none' as const, failure: null, refundedMinor: '0' };
  const state =
    intent.state === 'created' || intent.state === 'pending'
      ? ('paying' as const)
      : intent.state === 'captured'
        ? ('paid' as const)
        : intent.state === 'refunded' || intent.state === 'partly_refunded'
          ? intent.state
          : ('failed' as const);
  return {
    state,
    failure:
      state === 'failed' && intent.failureClass !== null ? FAILURES[intent.failureClass] : null,
    refundedMinor: intent.refundedMinor.toString(),
  };
}

const problem = (status: number, title: string, code?: string): BffResponse => ({
  status,
  body: { type: 'about:blank', title, status, ...(code === undefined ? {} : { code }) },
  headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
});
const answer = (body: unknown): BffResponse => ({
  status: 200,
  body,
  headers: { 'cache-control': 'no-store' },
});

/** A saved address to its own buyer: the words revealed here, for their browser alone (0101). */
const addressShown = (view: AddressView) =>
  buyerAddress.parse({
    address: view.address,
    label: view.label ?? null,
    pincode: view.pincode,
    stateCode: view.stateCode,
    createdAt: view.createdAt.toISOString(),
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
const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};

class Refused extends Error {
  constructor(readonly response: BffResponse) {
    super('refused');
  }
}

/** A wire form from the buyer contract, by what it does. */
interface Form<T> {
  readonly safeParse: (value: unknown) => { success: true; data: T } | { success: false };
}

function parsed<T>(schema: Form<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Refused(problem(400, 'Check the request'));
  return result.data;
}
const one = (request: BffRequest, key: string): string | undefined => {
  const value = request.query[key];
  return typeof value === 'string' ? value : value?.[0];
};
/** `a,b,c` from the query: listings, each once, at most a bag's worth. */
function listingsOf(text: string): string[] {
  const refs = text.split(',').filter(Boolean);
  if (refs.length === 0 || refs.length > BUYER_BAG_MOST || new Set(refs).size !== refs.length) {
    throw new Refused(problem(400, 'Check the request'));
  }
  return refs;
}

/** A change comes from the buyer site's own pages, by the browser's own word, or not at all. */
function fromTheSite(request: BffRequest, siteOrigin: string): boolean {
  const browser = request.browser;
  if (browser?.origin !== siteOrigin) return false;
  return browser.fetchSite === undefined || browser.fetchSite === 'same-origin';
}

function callerOf(request: BffRequest) {
  const caller = request.caller;
  if (caller?.accountKind !== 'buyer' || !caller.sessionId) {
    throw new Refused(problem(401, 'Sign in again', 'AUTH.SESSION_OVER'));
  }
  return {
    actor: caller.actor,
    onBehalfOf: caller.onBehalfOf,
    sessionId: caller.sessionId,
    correlationId: request.correlationId,
  };
}

type Run = (request: BffRequest, reader: Reader) => Promise<BffResponse>;

/**
 * The buyer's shop (stage 3; tasks 3.25 to 3.28; decision 0096): the bag, a guest's bag and its
 * merge at sign-in, the pincode check, addresses, checkout and orders, each from SVC-09. A guest's
 * routes are public: what names the bag is the UUID its browser keeps.
 */
export function buyerShopRoutes(input: {
  readonly order: () => OrderContract;
  /** SVC-10, for what became of each order's payment. */
  readonly payments: () => Pick<PaymentIntentsContract, 'view'>;
  readonly sources: Sources;
  readonly view: PublicView;
  readonly siteOrigin: string;
}) {
  const { order, payments, sources, view, siteOrigin } = input;

  /** Each line's card, from the catalogue's public read; a listing no longer shown has none. */
  async function cardsOf(
    reader: Reader,
    listings: readonly string[],
  ): Promise<Map<string, BuyerCard>> {
    if (listings.length === 0) return new Map();
    const found: readonly PublicListing[] = await sources
      .catalogue()
      .listings({ listings: [...new Set(listings)], limit: BUYER_BAG_MOST * 2 }, view);
    const cards = await reader.cards(found);
    return new Map(cards.map((card) => [card.listing, card]));
  }

  async function bagOf(reader: Reader, cart: CartView, guestCart: string | null) {
    const cards = await cardsOf(
      reader,
      cart.lines.map(({ listing }) => listing),
    );
    return buyerBag.parse({
      guestCart,
      lines: cart.lines.map((line) => ({
        piece: line.piece,
        listing: line.listing,
        card: cards.get(line.listing) ?? null,
        heldUntil: line.heldUntil?.toISOString() ?? null,
      })),
    });
  }

  async function ordersOf(reader: Reader, found: readonly OrderView[]) {
    const cards = await cardsOf(
      reader,
      found.flatMap(({ lines }) => lines.map(({ listing }) => listing)),
    );
    const intents = await Promise.all(
      found.map((one) =>
        one.paymentIntent === null ? Promise.resolve(null) : payments().view(one.paymentIntent),
      ),
    );
    return found.map((one, i) =>
      buyerOrder.parse({
        sampleNotes: view.includeSynthetic && one.isSynthetic,
        order: one.order,
        state: one.state,
        placedAt: one.placedAt.toISOString(),
        totalMinor: one.payableMinor,
        lines: one.lines.map((line) => ({
          lineNo: line.lineNo,
          piece: line.piece,
          listing: line.listing,
          priceMinor: line.unitPriceMinor,
          card: cards.get(line.listing) ?? null,
        })),
        promise: {
          dispatchBy: one.promise.dispatchBy,
          deliveryEarliest: one.promise.deliveryEarliest,
          deliveryLatest: one.promise.deliveryLatest,
          text: one.promise.displayedText,
        },
        timeline: one.timeline.map((entry) => ({
          kind: entry.kind,
          confidence: entry.confidence,
          occurredAt: entry.occurredAt.toISOString(),
          expectedOn: entry.expectedOn,
        })),
        cancelReason: one.cancelReason,
        payment: paymentShown(intents[i] ?? null),
        returns: one.returns.map((asked) => ({
          piece: asked.piece,
          claim: asked.claim,
          state: asked.state,
          requestedAt: asked.requestedAt.toISOString(),
          decidedAt: asked.decidedAt?.toISOString() ?? null,
          reasoning: asked.reasoning,
          receivedAt: asked.receivedAt?.toISOString() ?? null,
        })),
        isSample: one.isSynthetic,
      }),
    );
  }

  const routes: Record<string, { readonly isPublic: boolean; readonly run: Run }> = {
    'GET /bag': {
      isPublic: false,
      run: async (request, reader) =>
        answer(await bagOf(reader, await order().cart(callerOf(request)), null)),
    },
    'POST /bag/add': {
      isPublic: false,
      async run(request, reader) {
        const { listing } = parsed(buyerShopInput.add, request.body);
        return answer(
          await bagOf(reader, await order().addToCart(callerOf(request), listing), null),
        );
      },
    },
    'POST /bag/remove': {
      isPublic: false,
      async run(request, reader) {
        const { piece } = parsed(buyerShopInput.remove, request.body);
        return answer(
          await bagOf(reader, await order().removeFromCart(callerOf(request), piece), null),
        );
      },
    },
    'POST /bag/merge': {
      isPublic: false,
      async run(request, reader) {
        const merge = parsed(buyerShopInput.merge, request.body);
        return answer(
          await bagOf(reader, await order().mergeGuestCart(callerOf(request), merge), null),
        );
      },
    },
    'GET /guest-bag': {
      isPublic: true,
      async run(request, reader) {
        const query = parsed(buyerShopQuery.guestBag, {
          cart: one(request, 'cart'),
          listings: one(request, 'listings') ?? '',
        });
        const listings = query.listings === '' ? [] : listingsOf(query.listings);
        const cart = await order().guestCart(query.cart, listings, {
          isSynthetic: view.includeSynthetic,
        });
        return answer(await bagOf(reader, cart, query.cart));
      },
    },
    'POST /guest-bag/add': {
      isPublic: true,
      async run(request) {
        const add = parsed(buyerShopInput.guestAdd, request.body);
        const hold = await order().guestAdd({
          guestCart: add.guestCart,
          listing: add.listing,
          correlationId: request.correlationId,
          isSynthetic: view.includeSynthetic,
        });
        return answer({
          guestCart: hold.guestCart,
          piece: hold.piece,
          listing: hold.listing,
          heldUntil: hold.heldUntil.toISOString(),
        });
      },
    },
    'POST /guest-bag/remove': {
      isPublic: true,
      async run(request) {
        const remove = parsed(buyerShopInput.guestRemove, request.body);
        await order().guestRemove({ ...remove, correlationId: request.correlationId });
        return { status: 204, headers: { 'cache-control': 'no-store' } };
      },
    },
    'GET /quote': {
      isPublic: true,
      async run(request) {
        const query = parsed(buyerShopQuery.quote, {
          pincode: one(request, 'pincode'),
          listings: one(request, 'listings') ?? '',
        });
        const quoted = await order().quote({
          pincode: query.pincode,
          listings: listingsOf(query.listings),
          correlationId: request.correlationId,
          isSynthetic: view.includeSynthetic,
        });
        return answer(buyerQuote.parse(quoted));
      },
    },
    'GET /addresses': {
      isPublic: false,
      async run(request) {
        const found = await order().addresses(callerOf(request));
        return answer(found.map(addressShown));
      },
    },
    'POST /addresses': {
      isPublic: false,
      async run(request) {
        const given = parsed(buyerShopInput.address, request.body);
        const saved = await order().saveAddress(callerOf(request), {
          name: Personal.of(given.name),
          label: given.label ?? null,
          line1: Personal.of(given.line1),
          line2: given.line2 === null || given.line2 === '' ? null : Personal.of(given.line2),
          city: Personal.of(given.city),
          phone: Personal.of(given.phone),
          pincode: given.pincode,
          stateCode: given.stateCode,
        });
        return answer(addressShown(saved));
      },
    },
    'POST /addresses/remove': {
      isPublic: false,
      async run(request) {
        const { address } = parsed(buyerShopInput.retire, request.body);
        await order().retireAddress(callerOf(request), address);
        return { status: 204, headers: { 'cache-control': 'no-store' } };
      },
    },
    'POST /checkout': {
      isPublic: false,
      async run(request, reader) {
        const { address } = parsed(buyerShopInput.checkout, request.body);
        const placed = await order().placeOrder(callerOf(request), { address });
        const [shown] = await ordersOf(reader, [placed]);
        return answer(shown);
      },
    },
    'POST /pay': {
      isPublic: false,
      async run(request, reader) {
        const { order: ref } = parsed(buyerShopInput.pay, request.body);
        const begun = await order().pay(callerOf(request), ref);
        const [shown] = await ordersOf(reader, [begun.order]);
        return answer(buyerPaying.parse({ order: shown, url: begun.url }));
      },
    },
    'POST /pay/abandon': {
      isPublic: false,
      async run(request, reader) {
        const { order: ref } = parsed(buyerShopInput.pay, request.body);
        const [shown] = await ordersOf(reader, [
          await order().abandonPayment(callerOf(request), ref),
        ]);
        return answer(shown);
      },
    },
    'POST /return': {
      isPublic: false,
      async run(request, reader) {
        const asked = parsed(buyerShopInput.return, request.body);
        const [shown] = await ordersOf(reader, [
          await order().requestReturn(callerOf(request), {
            order: asked.order,
            piece: asked.piece,
            claim: asked.claim,
            ...(asked.note === undefined ? {} : { note: Personal.of(asked.note) }),
          }),
        ]);
        return answer(shown);
      },
    },
    'GET /orders': {
      isPublic: false,
      run: async (request, reader) =>
        answer(await ordersOf(reader, await order().orders(callerOf(request)))),
    },
    'GET /order': {
      isPublic: false,
      async run(request, reader) {
        const query = parsed(buyerShopQuery.order, { order: one(request, 'order') });
        const [shown] = await ordersOf(reader, [
          await order().order(callerOf(request), query.order),
        ]);
        return answer(shown);
      },
    },
  };

  const keyOf = (method: string, path: string) =>
    path.startsWith(BUYER_SHOP_PATH + '/')
      ? `${method} ${path.slice(BUYER_SHOP_PATH.length)}`
      : undefined;

  return {
    owns: (method: string, path: string) => routes[keyOf(method, path) ?? ''] !== undefined,
    isPublic: (method: string, path: string) =>
      routes[keyOf(method, path) ?? '']?.isPublic === true,
    async handle(request: BffRequest): Promise<BffResponse> {
      const route = routes[keyOf(request.method, request.path) ?? ''];
      if (route === undefined) return problem(404, 'not found');
      if (request.method !== 'GET' && !fromTheSite(request, siteOrigin)) {
        return problem(403, 'Request origin refused', 'BUYER.ORIGIN');
      }
      try {
        return await route.run(request, new Reader(sources, view));
      } catch (error) {
        if (error instanceof Refused) return error.response;
        const known = PROBLEMS[codeOf(error) ?? ''];
        if (known === undefined) throw error;
        return problem(known.status, 'Refused', known.code);
      }
    },
  };
}
