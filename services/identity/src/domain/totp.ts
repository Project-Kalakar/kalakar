import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// RFC 6238, as every authenticator app implements it: SHA-1, six digits, thirty seconds.
const STEP_SECONDS = 30;
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** A fresh secret: 20 bytes, in the base32 an authenticator reads. */
export function newTotpSecret(): string {
  return base32(randomBytes(20));
}

export function totpStep(at: Date): number {
  return Math.floor(at.getTime() / 1000 / STEP_SECONDS);
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', unbase32(secret)).update(counter).digest();
  const offset = (mac.at(-1) ?? 0) & 0x0f;
  return ((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}

/**
 * The time step a code belongs to, if it is right: this one or a neighbour, for a clock that is off.
 * A step at or before `usedUpTo` is refused, so a code that was seen once is worth nothing.
 */
export function matchTotp(
  secret: string,
  code: string,
  at: Date,
  usedUpTo: number | null,
): number | null {
  if (!/^[0-9]{6}$/.test(code)) return null;
  const now = totpStep(at);
  let matched: number | null = null;
  // Every candidate is computed, so the time taken does not say which one matched.
  for (const step of [now - 1, now, now + 1]) {
    const right = timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code));
    if (right && (usedUpTo === null || step > usedUpTo)) matched = step;
  }
  return matched;
}

export function stepStart(step: number): Date {
  return new Date(step * STEP_SECONDS * 1000);
}

/** What the authenticator scans. It names the account by its ID: no email, no name. */
export function otpauthUri(secret: string, account: string): string {
  const label = encodeURIComponent(`Kalakar:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=Kalakar&algorithm=SHA1&digits=6&period=30`;
}

function base32(bytes: Buffer): string {
  let bits = '';
  for (const byte of bytes) bits += byte.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) ?? [])
    .map((group) => BASE32.charAt(parseInt(group.padEnd(5, '0'), 2)))
    .join('');
}

function unbase32(text: string): Buffer {
  let bits = '';
  for (const char of text) {
    const value = BASE32.indexOf(char);
    if (value < 0) throw new Error('not base32');
    bits += value.toString(2).padStart(5, '0');
  }
  const bytes = (bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2));
  return Buffer.from(bytes);
}
