import type { CartLineView, CartView, GuestHold, ReservationView } from '@kalakar/contracts';
import { transaction, type Pool, type Tx } from '@kalakar/db';
import {
  fromDisplayId,
  isDisplayId,
  isUuidV7,
  newUuidV7,
  toDisplayId,
  type Id,
  type Uuid,
} from '@kalakar/ids';
import type { Caller } from '@kalakar/permissions';
import { OrderError } from '../domain/errors.js';
import { buyerOf } from './addresses.js';
import { GUEST_ACTOR, MOST_LINES, nowOf, type OrderDeps } from './deps.js';

/** A published one-of-one and its piece, as Catalogue names them now. */
export interface Listed {
  readonly listing: string;
  readonly listingId: Uuid;
  readonly piece: string;
  readonly pieceId: Uuid;
}

export async function listedPiece(
  deps: OrderDeps,
  listing: string,
  isSynthetic: boolean,
): Promise<Listed> {
  if (!isDisplayId('listing', listing)) throw new OrderError('ORDER.NOT_LISTED');
  const listingId = fromDisplayId('listing', listing);
  const found = await deps.listings().publishedListing(listingId);
  // A sibling set is stage 5's; a test account's listing does not exist for a real buyer.
  if (found?.kind !== 'unique' || found.pieceId === null || found.isSynthetic !== isSynthetic) {
    throw new OrderError('ORDER.NOT_LISTED');
  }
  const pieceId = found.pieceId as Uuid;
  return { listing, listingId, piece: toDisplayId('piece', pieceId as Id<'piece'>), pieceId };
}

/** SVC-08's refusals a buyer can cause, in Order's words. Anything else is a fault. */
async function reserving<T>(attempt: Promise<T>): Promise<T> {
  try {
    return await attempt;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === 'AVAIL.NOT_AVAILABLE' || code === 'AVAIL.UNKNOWN_PIECE') {
      throw new OrderError('ORDER.NOT_AVAILABLE');
    }
    throw error;
  }
}

interface LineRow {
  listing_id: Uuid;
  piece_id: Uuid;
}

const holdsByPiece = (holds: readonly ReservationView[]) =>
  new Map(
    holds
      .filter((hold) => hold.state === 'held')
      .flatMap((hold) => hold.pieces.map((piece) => [piece, hold] as const)),
  );

function viewOf(cart: string | null, lines: readonly LineRow[], holds: readonly ReservationView[]) {
  const held = holdsByPiece(holds);
  const shown: CartLineView[] = lines.map((line) => {
    const piece = toDisplayId('piece', line.piece_id as Id<'piece'>);
    const hold = held.get(piece);
    return {
      piece,
      listing: toDisplayId('listing', line.listing_id as Id<'listing'>),
      reservation: hold?.reservation ?? null,
      heldUntil: hold?.holdExpiresAt ?? null,
    };
  });
  return { cart, lines: shown } satisfies CartView;
}

async function activeCart(db: Pool | Tx, buyer: Uuid): Promise<Uuid | null> {
  const { rows } = await (db as Tx).query<{ cart_id: Uuid }>(
    `SELECT cart_id FROM app.cart WHERE owner_principal_id = $1 AND status = 'active'`,
    [buyer],
  );
  return rows[0]?.cart_id ?? null;
}

/** The buyer's one active cart, made the first time (DM-12 K01: one per buyer). */
async function cartFor(deps: OrderDeps, buyer: Uuid): Promise<Uuid> {
  const found = await activeCart(deps.pool, buyer);
  if (found !== null) return found;
  const cart = newUuidV7(nowOf(deps));
  await deps.pool.query(
    `INSERT INTO app.cart (cart_id, owner_principal_id, created_at) VALUES ($1, $2, $3)
     ON CONFLICT (owner_principal_id) WHERE status = 'active' DO NOTHING`,
    [cart, buyer, nowOf(deps)],
  );
  const made = await activeCart(deps.pool, buyer);
  if (made === null) throw new OrderError('ORDER.CART_CHANGED');
  return made;
}

export async function linesOf(db: Pool | Tx, cart: Uuid): Promise<LineRow[]> {
  const { rows } = await (db as Tx).query<LineRow>(
    `SELECT listing_id, piece_id FROM app.cart_line
      WHERE cart_id = $1 AND line_kind = 'piece' ORDER BY added_at, cart_line_id`,
    [cart],
  );
  return rows;
}

async function insertLine(db: Pool | Tx, cart: Uuid, listed: Listed, at: Date): Promise<void> {
  // D-20: the same unique piece is one line per cart, so a second add collapses into the first.
  await (db as Tx).query(
    `INSERT INTO app.cart_line (cart_line_id, cart_id, line_kind, listing_id, piece_id,
       requested_quantity, added_at)
     VALUES ($1, $2, 'piece', $3, $4, 1, $5) ON CONFLICT (cart_id, piece_id) DO NOTHING`,
    [newUuidV7(at), cart, listed.listingId, listed.pieceId, at],
  );
}

export async function cart(deps: OrderDeps, caller: Caller): Promise<CartView> {
  const { buyer } = await buyerOf(deps, caller);
  const found = await activeCart(deps.pool, buyer);
  if (found === null) return { cart: null, lines: [] };
  return viewOf(found, await linesOf(deps.pool, found), await deps.availability().heldFor(found));
}

/** A listed one-of-one into the buyer's cart, held for them for fifteen minutes (DM-11). */
export async function addToCart(
  deps: OrderDeps,
  caller: Caller,
  listing: string,
): Promise<CartView> {
  const { buyer, isSynthetic } = await buyerOf(deps, caller);
  const listed = await listedPiece(deps, listing, isSynthetic);
  const cartId = await cartFor(deps, buyer);
  const lines = await linesOf(deps.pool, cartId);
  const already = lines.some((line) => line.piece_id === listed.pieceId);
  if (!already && lines.length >= MOST_LINES) throw new OrderError('ORDER.TOO_MANY');
  const holds = await deps.availability().heldFor(cartId);
  if (!holdsByPiece(holds).has(listed.piece)) {
    await reserving(
      deps.availability().reserve({
        cart: cartId,
        piece: listed.piece,
        actor: caller.actor,
        correlationId: caller.correlationId,
        isSynthetic,
      }),
    );
  }
  await insertLine(deps.pool, cartId, listed, nowOf(deps));
  return viewOf(
    cartId,
    await linesOf(deps.pool, cartId),
    await deps.availability().heldFor(cartId),
  );
}

export async function removeFromCart(
  deps: OrderDeps,
  caller: Caller,
  piece: string,
): Promise<CartView> {
  if (!isDisplayId('piece', piece)) throw new OrderError('ORDER.BAD_REQUEST');
  const { buyer } = await buyerOf(deps, caller);
  const cartId = await activeCart(deps.pool, buyer);
  if (cartId === null) return { cart: null, lines: [] };
  await deps.pool.query(`DELETE FROM app.cart_line WHERE cart_id = $1 AND piece_id = $2`, [
    cartId,
    fromDisplayId('piece', piece),
  ]);
  const hold = holdsByPiece(await deps.availability().heldFor(cartId)).get(piece);
  if (hold !== undefined) {
    await deps.availability().releaseFromCart({
      reservation: hold.reservation,
      cart: cartId,
      actor: caller.actor,
      correlationId: caller.correlationId,
    });
  }
  return viewOf(
    cartId,
    await linesOf(deps.pool, cartId),
    await deps.availability().heldFor(cartId),
  );
}

/**
 * D-20 at sign-in (DM-12 §03): once per guest cart, keyed by its UUID. The browser's lines are each
 * checked against Catalogue and collapse into the buyer's; then SVC-08 moves every live hold of the
 * guest cart in one statement. A merge repeated adds nothing and moves nothing.
 */
export async function mergeGuestCart(
  deps: OrderDeps,
  caller: Caller,
  input: { readonly guestCart: string; readonly listings: readonly string[] },
): Promise<CartView> {
  if (!isUuidV7(input.guestCart) || input.listings.length > MOST_LINES) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const { buyer, isSynthetic } = await buyerOf(deps, caller);
  const cartId = await cartFor(deps, buyer);
  if (cartId === input.guestCart) throw new OrderError('ORDER.BAD_REQUEST');
  const listed: Listed[] = [];
  for (const listing of new Set(input.listings)) {
    try {
      listed.push(await listedPiece(deps, listing, isSynthetic));
    } catch (error) {
      // A line no longer listed is left behind; the browser's list is not trusted.
      if (!(error instanceof OrderError)) throw error;
    }
  }
  const now = nowOf(deps);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rowCount } = await tx.query(
      `INSERT INTO app.cart_merge (guest_cart_id, into_cart_id, merged_at, had_capped_line)
       VALUES ($1, $2, $3, false) ON CONFLICT (guest_cart_id) DO NOTHING`,
      [input.guestCart, cartId, now],
    );
    if (rowCount === 0) return; // merged once already: its lines are there
    const room = MOST_LINES - (await linesOf(tx, cartId)).length;
    for (const one of listed.slice(0, Math.max(room, 0))) await insertLine(tx, cartId, one, now);
  });
  await deps.availability().mergeCarts({
    guestCart: input.guestCart,
    intoCart: cartId,
    actor: caller.actor,
    correlationId: caller.correlationId,
  });
  return viewOf(
    cartId,
    await linesOf(deps.pool, cartId),
    await deps.availability().heldFor(cartId),
  );
}

/** A guest's piece: a hold for the guest cart, made by Order's own principal (decision 0093). */
export async function guestAdd(
  deps: OrderDeps,
  input: {
    readonly guestCart: string | null;
    readonly listing: string;
    readonly correlationId: string;
    readonly isSynthetic: boolean;
  },
): Promise<GuestHold> {
  if (input.guestCart !== null && !isUuidV7(input.guestCart)) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const listed = await listedPiece(deps, input.listing, input.isSynthetic);
  const guestCart = input.guestCart ?? newUuidV7(nowOf(deps));
  const holds = await deps.availability().heldFor(guestCart);
  const mine = holdsByPiece(holds).get(listed.piece);
  if (mine === undefined && holds.length >= MOST_LINES) throw new OrderError('ORDER.TOO_MANY');
  const hold =
    mine ??
    (await reserving(
      deps.availability().reserve({
        cart: guestCart,
        piece: listed.piece,
        actor: GUEST_ACTOR,
        correlationId: input.correlationId,
        isSynthetic: input.isSynthetic,
      }),
    ));
  if (hold.holdExpiresAt === null) throw new OrderError('ORDER.NOT_AVAILABLE');
  return {
    guestCart,
    piece: listed.piece,
    listing: listed.listing,
    reservation: hold.reservation,
    heldUntil: hold.holdExpiresAt,
  };
}

export async function guestRemove(
  deps: OrderDeps,
  input: { readonly guestCart: string; readonly piece: string; readonly correlationId: string },
): Promise<void> {
  if (!isUuidV7(input.guestCart) || !isDisplayId('piece', input.piece)) {
    throw new OrderError('ORDER.BAD_REQUEST');
  }
  const hold = holdsByPiece(await deps.availability().heldFor(input.guestCart)).get(input.piece);
  if (hold === undefined) return;
  await deps.availability().releaseFromCart({
    reservation: hold.reservation,
    cart: input.guestCart,
    actor: GUEST_ACTOR,
    correlationId: input.correlationId,
  });
}

/** The guest's lines as the browser lists them, each checked, beside SVC-08's holds. */
export async function guestCart(
  deps: OrderDeps,
  cartId: string,
  listings: readonly string[],
  view: { readonly isSynthetic: boolean },
): Promise<CartView> {
  if (!isUuidV7(cartId) || listings.length > MOST_LINES) throw new OrderError('ORDER.BAD_REQUEST');
  const lines: LineRow[] = [];
  for (const listing of new Set(listings)) {
    try {
      const listed = await listedPiece(deps, listing, view.isSynthetic);
      lines.push({ listing_id: listed.listingId, piece_id: listed.pieceId });
    } catch (error) {
      if (!(error instanceof OrderError)) throw error;
    }
  }
  return viewOf(cartId, lines, await deps.availability().heldFor(cartId));
}
