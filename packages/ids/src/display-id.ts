import { IdError } from './errors.js';
import { isPrefix, type Prefix } from './registry.js';
import { bigIntToUuid, newUuidV7, uuidToBigInt, type Uuid } from './uuid.js';

declare const entityBrand: unique symbol;

/** An entity's internal key: `Id<'piece'>` cannot be passed where `Id<'order'>` is expected. */
export type Id<P extends Prefix> = Uuid & { readonly [entityBrand]: P };

/** An entity's display ID, for example `piece_01J4QMS2HHFHH9Y11BFSEHMR1K`. */
export type DisplayId<P extends Prefix = Prefix> = `${P}_${string}`;

// Crockford base32: no I, L, O or U.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
// 26 characters carry 130 bits and a UUID has 128, so the first character is 0-7 (DM-00 §06).
const BODY = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

/** Mints a new key for an entity. */
export function newId<P extends Prefix>(prefix: P, at?: Date): Id<P> {
  if (!isPrefix(prefix)) throw new IdError('ID.UNKNOWN_PREFIX');
  return newUuidV7(at) as Id<P>;
}

/** The same key in its other encoding. */
export function toDisplayId<P extends Prefix>(prefix: P, id: Id<P>): DisplayId<P> {
  if (!isPrefix(prefix)) throw new IdError('ID.UNKNOWN_PREFIX');
  return `${prefix}_${crockfordEncode(id)}`;
}

/** Decodes a display ID of one known entity; refuses any other prefix or a malformed body. */
export function fromDisplayId<P extends Prefix>(prefix: P, text: string): Id<P> {
  const parsed = parseDisplayId(text);
  if (parsed.prefix !== prefix) throw new IdError('ID.WRONG_PREFIX', `expected ${prefix}_`);
  return parsed.id as Id<P>;
}

/**
 * Decodes a display ID whose entity is not known beforehand.
 *
 * Only the canonical form is accepted (upper case, no look-alike letters), because that is what
 * every schema's CHECK accepts.
 */
export function parseDisplayId(text: string): { readonly prefix: Prefix; readonly id: Uuid } {
  const at = text.indexOf('_');
  const prefix = text.slice(0, Math.max(at, 0));
  const body = text.slice(at + 1);
  if (at < 1 || !BODY.test(body)) throw new IdError('ID.BAD_DISPLAY_ID');
  if (!isPrefix(prefix)) throw new IdError('ID.UNKNOWN_PREFIX');
  return { prefix, id: crockfordDecode(body) };
}

export function isDisplayId<P extends Prefix>(prefix: P, text: string): text is DisplayId<P> {
  return (
    isPrefix(prefix) && text.startsWith(`${prefix}_`) && BODY.test(text.slice(prefix.length + 1))
  );
}

function crockfordEncode(id: Uuid): string {
  let rest = uuidToBigInt(id);
  let out = '';
  for (let i = 0; i < 26; i += 1) {
    out = ALPHABET.charAt(Number(rest & 31n)) + out;
    rest >>= 5n;
  }
  return out;
}

function crockfordDecode(body: string): Uuid {
  let value = 0n;
  for (const char of body) value = (value << 5n) | BigInt(ALPHABET.indexOf(char));
  return bigIntToUuid(value);
}
