import { randomInt } from 'node:crypto';

// DM-07 §04: the verification reference, the one identifier a buyer ever handles. Twelve characters
// of Crockford base32 (no I, L, O or U), the first eleven drawn by a CSPRNG and the twelfth
// Crockford's own check symbol, computed modulo 37. Five of the thirty-seven check symbols are not
// base32, so a body whose check would be one of them is drawn again: every character stays in the
// one alphabet and the prime modulus still catches every single substitution and every adjacent
// transposition. The database checks the same symbol (`app.crockford_checksum_holds`).

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CHECK_ALPHABET = `${ALPHABET}*~$=U`;
const BODY_LENGTH = 11;
const SHAPE = /^[0-9A-HJKMNP-TV-Z]{12}$/;

/** A random source: an integer in [0, max). Tests may pass their own; production uses the CSPRNG. */
export type Draw = (max: number) => number;

const csprng: Draw = (max) => randomInt(max);

/** The check symbol of an eleven-symbol body, which may be one of the five outside base32. */
export function checkSymbol(body: string): string {
  let value = 0n;
  for (const symbol of body) {
    const at = ALPHABET.indexOf(symbol);
    if (at < 0) throw new RangeError('not Crockford base32');
    value = value * 32n + BigInt(at);
  }
  return CHECK_ALPHABET.charAt(Number(value % 37n));
}

/** A new reference. On average 0.16 bodies are drawn again (DM-07 §04's rejection sampling). */
export function mintReference(draw: Draw = csprng): string {
  for (;;) {
    let body = '';
    for (let i = 0; i < BODY_LENGTH; i += 1) body += ALPHABET.charAt(draw(32));
    const check = checkSymbol(body);
    if (ALPHABET.includes(check)) return body + check;
  }
}

/** Whether a reference in its stored form is well formed and its check symbol holds. */
export function referenceHolds(reference: string): boolean {
  return SHAPE.test(reference) && checkSymbol(reference.slice(0, BODY_LENGTH)) === reference[11];
}

/**
 * What a person typed or a scanner read, in the stored form, or null when it cannot be a reference.
 * Case-insensitive, with spaces and hyphens ignored and Crockford's look-alikes read as he says to:
 * O as 0, I and L as 1. U is never a symbol. A mistyped character then fails the check rather than
 * resolving to somebody else's object (blueprint §09).
 */
export function readReference(typed: string): string | null {
  const text = typed
    .trim()
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
  return referenceHolds(text) ? text : null;
}
