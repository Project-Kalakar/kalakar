import {
  buyerAccount,
  buyerAddress,
  buyerBag,
  buyerOrder,
  buyerPaying,
  buyerQuote,
  type BuyerAccount,
  type BuyerAddress,
  type BuyerAddressInput,
  type BuyerBag,
  type BuyerOrder,
  type BuyerPaying,
  type BuyerQuote,
  type BuyerShopProblem,
} from '@kalakar/contracts/buyer';

/**
 * The shop's calls from the browser (decision 0096), through this site's own address: the buyer's
 * cookies live here and only the BFF reads them. A guest's bag is SVC-08's holds under a UUID this
 * browser keeps, with the listings it holds (decision 0093); it is merged into the buyer's own bag
 * once they sign in.
 */
const SHOP = '/api/buyer/shop';
const GUEST_KEY = 'klk.guest-bag';
/** Every page that shows the bag listens for this after a change. */
export const BAG_CHANGED = 'kalakar:bag';

export class ShopRefused extends Error {
  constructor(
    readonly status: number,
    readonly code: BuyerShopProblem | null,
  ) {
    super(code ?? `The shop answered ${String(status)}`);
  }
}

interface GuestBag {
  readonly guestCart: string | null;
  readonly listings: readonly string[];
}

export function guestBag(): GuestBag {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(GUEST_KEY) ?? 'null');
    if (typeof kept === 'object' && kept !== null && 'listings' in kept && 'guestCart' in kept) {
      const { guestCart, listings } = kept;
      if (
        (guestCart === null || typeof guestCart === 'string') &&
        Array.isArray(listings) &&
        listings.every((one) => typeof one === 'string')
      ) {
        return { guestCart, listings: listings };
      }
    }
  } catch {
    // Storage refused or unreadable: the guest has no bag here.
  }
  return { guestCart: null, listings: [] };
}

function keepGuest(bag: GuestBag): void {
  try {
    if (bag.listings.length === 0) localStorage.removeItem(GUEST_KEY);
    else localStorage.setItem(GUEST_KEY, JSON.stringify(bag));
  } catch {
    // A browser that keeps nothing keeps no guest bag; the hold still runs out by itself.
  }
}

const changed = () => dispatchEvent(new Event(BAG_CHANGED));

async function call(
  path: string,
  init: { method?: string; body?: unknown } = {},
  base = SHOP,
): Promise<unknown> {
  const send = () =>
    fetch(base + path, {
      method: init.method ?? 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: init.body === undefined ? {} : { 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
  let response = await send();
  // The access cookie lasts fifteen minutes; renew once and ask again (decision 0050).
  if (response.status === 401) {
    const renewed = await fetch('/api/buyer/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
    });
    if (renewed.status === 204) response = await send();
  }
  if (response.status === 204) return null;
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code =
      typeof body === 'object' && body !== null && 'code' in body && typeof body.code === 'string'
        ? (body.code as BuyerShopProblem)
        : null;
    throw new ShopRefused(response.status, code);
  }
  return body;
}

/** The bag as it stands: the buyer's own, or this browser's guest bag. */
export async function readBag(signedIn: boolean): Promise<BuyerBag> {
  if (signedIn) return buyerBag.parse(await call('/bag'));
  const guest = guestBag();
  if (guest.guestCart === null || guest.listings.length === 0)
    return { guestCart: null, lines: [] };
  const query = new URLSearchParams({ cart: guest.guestCart, listings: guest.listings.join(',') });
  return buyerBag.parse(await call(`/guest-bag?${query.toString()}`));
}

/** One piece into the bag, held for fifteen minutes. */
export async function addToBag(listing: string, signedIn: boolean): Promise<void> {
  if (signedIn) {
    await call('/bag/add', { method: 'POST', body: { listing } });
  } else {
    const guest = guestBag();
    const hold = (await call('/guest-bag/add', {
      method: 'POST',
      body: { guestCart: guest.guestCart, listing },
    })) as { guestCart: string };
    keepGuest({
      guestCart: hold.guestCart,
      listings: [...guest.listings.filter((one) => one !== listing), listing],
    });
  }
  changed();
}

export async function removeFromBag(
  line: { readonly piece: string; readonly listing: string },
  signedIn: boolean,
): Promise<void> {
  if (signedIn) {
    await call('/bag/remove', { method: 'POST', body: { piece: line.piece } });
  } else {
    const guest = guestBag();
    if (guest.guestCart !== null) {
      await call('/guest-bag/remove', {
        method: 'POST',
        body: { guestCart: guest.guestCart, piece: line.piece },
      });
    }
    keepGuest({ ...guest, listings: guest.listings.filter((one) => one !== line.listing) });
  }
  changed();
}

/** D-20 at sign-in: this browser's guest bag joins the buyer's, once, and is forgotten here. */
export async function mergeGuestBag(): Promise<void> {
  const guest = guestBag();
  if (guest.guestCart === null || guest.listings.length === 0) return;
  await call('/bag/merge', {
    method: 'POST',
    body: { guestCart: guest.guestCart, listings: guest.listings },
  });
  keepGuest({ guestCart: null, listings: [] });
  changed();
}

export async function quote(pincode: string, listings: readonly string[]): Promise<BuyerQuote> {
  const query = new URLSearchParams({ pincode, listings: listings.join(',') });
  return buyerQuote.parse(await call(`/quote?${query.toString()}`));
}

/** The buyer's own name and address, as Google gave them (decision 0101). */
export async function readAccount(): Promise<BuyerAccount> {
  return buyerAccount.parse(await call('/account', {}, '/api/buyer'));
}

export async function addresses(): Promise<BuyerAddress[]> {
  const found = await call('/addresses');
  return Array.isArray(found) ? found.map((one) => buyerAddress.parse(one)) : [];
}

export async function saveAddress(input: BuyerAddressInput): Promise<BuyerAddress> {
  return buyerAddress.parse(await call('/addresses', { method: 'POST', body: input }));
}

export async function removeAddress(address: string): Promise<void> {
  await call('/addresses/remove', { method: 'POST', body: { address } });
}

export async function placeOrder(address: string): Promise<BuyerOrder> {
  const placed = buyerOrder.parse(await call('/checkout', { method: 'POST', body: { address } }));
  changed();
  return placed;
}

export async function orders(): Promise<BuyerOrder[]> {
  const found = await call('/orders');
  return Array.isArray(found) ? found.map((one) => buyerOrder.parse(one)) : [];
}

export async function order(ref: string): Promise<BuyerOrder> {
  return buyerOrder.parse(await call(`/order?order=${encodeURIComponent(ref)}`));
}

/** Payment begins for a placed order (decision 0097): where the browser goes to pay. */
export async function pay(ref: string): Promise<BuyerPaying> {
  return buyerPaying.parse(await call('/pay', { method: 'POST', body: { order: ref } }));
}

/** A return of one delivered piece, within its seven days (F-14). */
export async function requestReturn(input: {
  readonly note?: string;
  readonly order: string;
  readonly piece: string;
  readonly claim: BuyerOrder['returns'][number]['claim'];
}): Promise<BuyerOrder> {
  return buyerOrder.parse(await call('/return', { method: 'POST', body: input }));
}

/** The buyer closed the gateway's window without paying. */
export async function abandonPayment(ref: string): Promise<BuyerOrder> {
  return buyerOrder.parse(await call('/pay/abandon', { method: 'POST', body: { order: ref } }));
}

/** A whole-rupee amount from paise, as the design writes prices. */
export function rupeesOf(minor: string): string {
  const paise = BigInt(minor);
  const whole = paise / 100n;
  const rest = paise % 100n;
  const text = '₹' + Number(whole).toLocaleString('en-IN');
  return rest === 0n ? text : `${text}.${rest.toString().padStart(2, '0')}`;
}

/** What each refusal means to the buyer, in the design's voice. */
export const SHOP_WORDS: Readonly<Record<BuyerShopProblem, string>> = {
  'ORDER.BAD_ADDRESS': 'Check the address: every part is needed.',
  'ORDER.BAD_PINCODE': 'Pincodes have 6 digits.',
  'ORDER.UNKNOWN_ADDRESS': 'That address is not one of yours any more. Choose another.',
  'ORDER.NOT_LISTED': 'This piece is no longer on sale.',
  'ORDER.NOT_AVAILABLE':
    'Someone else is holding this piece right now. If they don’t check out, it comes back.',
  'ORDER.EMPTY_CART': 'Your bag is empty.',
  'ORDER.TOO_MANY': 'A bag holds at most 20 pieces.',
  'ORDER.NO_PRICE': 'This piece has no price yet, so it cannot be bought today.',
  'ORDER.UNSERVICEABLE': 'We don’t deliver to that pincode yet. Try another address.',
  'ORDER.CART_CHANGED': 'Your bag changed while you checked out. Look at it again.',
  'ORDER.UNKNOWN_ORDER': 'We can’t find that order.',
  'ORDER.NOT_PROMISABLE': 'We can’t give a delivery date for that pincode yet.',
  'ORDER.HOLD_ENDED':
    'Your 15-minute hold ended before you paid. Hold the pieces again from your bag.',
  'ORDER.NOT_PAYABLE': 'This order can’t be paid for again. Check out once more from your bag.',
  'ORDER.PAYMENT_UNAVAILABLE':
    'We can’t reach the payment service right now. You haven’t been charged; please try again.',
  'ORDER.STILL_PAYING': 'Your payment is still being confirmed by your bank. Please wait a moment.',
  'ORDER.NOT_RETURNABLE':
    'That piece can’t be returned from here: it hasn’t been delivered to you.',
  'ORDER.RETURN_WINDOW_OVER':
    'Returns close 7 days after delivery, and this piece’s window has closed.',
  'ORDER.RETURN_EXISTS': 'You’ve already asked to return this piece.',
  'AUTH.SESSION_OVER': 'Please sign in again.',
};

export const wordsOf = (error: unknown): string =>
  error instanceof ShopRefused && error.code !== null
    ? SHOP_WORDS[error.code]
    : 'Something went wrong on our side. Please try again.';
