/** A UUIDv7 made in the browser: a request's own ID, so that a retry is the same request. */
export function uuidV7(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let time = Date.now();
  for (let i = 5; i >= 0; i--) {
    bytes[i] = time % 256;
    time = Math.floor(time / 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-');
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A new display ID (`listing_…`): a fresh UUIDv7 in Crockford base32, 26 symbols (DM-00 §06). */
export function newRef(prefix: 'craft' | 'listing' | 'coll'): string {
  let value = BigInt(`0x${uuidV7().replaceAll('-', '')}`);
  let body = '';
  for (let i = 0; i < 26; i += 1) {
    body = CROCKFORD.charAt(Number(value & 31n)) + body;
    value >>= 5n;
  }
  return `${prefix}_${body}`;
}
