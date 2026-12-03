import { classifyField } from './fields.js';
import { Personal } from './personal.js';

/** A log field: what `redact` gives back. */
export type Safe =
  string | number | boolean | null | readonly Safe[] | { readonly [k: string]: Safe };

const REDACTED = '[redacted]';
const VAULT_TOKEN = /^tok_[0-9A-HJKMNP-TV-Z]{26}$/;
// An identifier or an instant holds long digit runs that are not a phone number.
const IDENTIFIER =
  /^([a-z]+_[0-9A-HJKMNP-TV-Z]{26}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9]{4}-[0-9]{2}-[0-9]{2}(T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})?)?|-?[0-9]{1,9})$/;

/** What a personal value looks like wherever it stands. The order matters only for overlaps. */
const PATTERNS: readonly RegExp[] = [
  /[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[A-Za-z]{2,}/g, // email
  /\b[A-Za-z0-9._-]{2,}@[A-Za-z]{2,}\b/g, // UPI address
  /\b[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]\b/g, // GSTIN
  /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, // PAN
  /\b[A-Z]{4}0[A-Z0-9]{6}\b/g, // IFSC
  /\b(?:[0-9]{1,3}\.){3}[0-9]{1,3}\b/g, // IPv4
  /(?<![0-9A-Za-z:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![0-9A-Za-z:])/g, // IPv6
  /\+?[0-9](?:[\s()-]?[0-9]){9,}/g, // phone, account, card
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, // an access token
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, // a JWT
];

/** Personal values inside a text, replaced. */
export function redactText(text: string): string {
  if (VAULT_TOKEN.test(text) || IDENTIFIER.test(text)) return text;
  return PATTERNS.reduce((out, pattern) => out.replace(pattern, REDACTED), text);
}

/**
 * A copy of `value` that is safe to log (plan §B11): personal fields by their name, personal
 * values by their shape, and anything with no settled form refused rather than guessed at.
 *
 * It is the last line, not the first: nothing personal should reach a log line at all.
 */
export function redact(value: unknown, name = ''): Safe {
  if (value === null || value === undefined) return null;
  const kind = classifyField(name);
  if (kind === 'personal' || kind === 'blind_index') return REDACTED;
  if (Personal.is(value)) return REDACTED;
  if (typeof value === 'string') {
    return kind === 'token' && !VAULT_TOKEN.test(value) ? REDACTED : redactText(value);
  }
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') {
    // A phone number held as a number. Counts, instants and money have their own names.
    return Number.isSafeInteger(value) && Math.abs(value) >= 1e9 && !COUNT.test(name)
      ? REDACTED
      : value;
  }
  if (typeof value === 'bigint') {
    return COUNT.test(name) || value.toString().length < 10 ? value.toString() : REDACTED;
  }
  if (typeof value !== 'object') return REDACTED;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  if (Array.isArray(value)) return value.map((item) => redact(item, name));
  if (value instanceof Error) {
    // Never its message: PostgreSQL and MongoDB quote the row that was refused.
    const code = (value as { code?: unknown }).code;
    return {
      error: redactText(value.name),
      ...(typeof code === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(code) ? { code } : {}),
    };
  }
  if (!isPlain(value)) return REDACTED;
  return Object.fromEntries(Object.entries(value).map(([key, field]) => [key, redact(field, key)]));
}

const COUNT = /(_ms|_at|_minor|_bytes|_count|^rows|^count|^version|_seq|^seq)$|At$|Ms$|Minor$/;

function isPlain(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
