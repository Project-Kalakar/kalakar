import { AuditError } from './errors.js';

/** One side of a diff: field names (dotted for a nested path) to a string or null (DM-17 §06). */
export type FlatMap = Readonly<Record<string, string | null>>;

const FIELD = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
const CONTACT_FIELD =
  /(^|\.)(phone|mobile|email|address|postal_address|ip|ip_address|user_agent|upi_vpa|bank_account|account_number|ifsc|full_name|password|otp)$/;
const TYPED_BY_NAME = /(_token|_minor|_id|_at|_date|_bp|_seq|_version)$/;
const VAULT_TOKEN = /^tok_[0-9A-HJKMNP-TV-Z]{26}$/;
const EMAIL = /[^@\s]+@[^@\s]+\.[A-Za-z]/;
const TEN_DIGITS = /(\+?[0-9] ?){10,}/;

/**
 * Flattens a row or a document to what a diff may hold: an integer in decimal, an instant in
 * RFC 3339, a boolean as `true` or `false`, a nested path with dots, an array element by index.
 * A float is refused, and so is anything with no settled text form.
 */
export function flatten(value: Readonly<Record<string, unknown>>): FlatMap {
  const out: Record<string, string | null> = {};
  for (const [key, field] of Object.entries(value)) add(out, key, field);
  return out;
}

/** The fields that differ, each side naming the same ones, as an update's diff needs. */
export function changedFields(
  before: Readonly<Record<string, unknown>>,
  after: Readonly<Record<string, unknown>>,
): { readonly before: FlatMap; readonly after: FlatMap } {
  const old = flatten(before);
  const now = flatten(after);
  const changed = [...new Set([...Object.keys(old), ...Object.keys(now)])].filter(
    (name) => (old[name] ?? null) !== (now[name] ?? null),
  );
  const side = (map: FlatMap) =>
    Object.fromEntries(changed.map((name) => [name, map[name] ?? null]));
  return { before: side(old), after: side(now) };
}

/** DM-17 §06's rules, so a producer is told here and not by the consumer later. */
export function checkDiff(map: FlatMap): void {
  if (Object.keys(map).length === 0) throw new AuditError('AUDIT.DIFF_SHAPE', 'empty');
  for (const [name, value] of Object.entries(map)) {
    if (!FIELD.test(name)) throw new AuditError('AUDIT.DIFF_SHAPE', 'field name');
    if (name.includes('bidx')) throw new AuditError('AUDIT.DIFF_PERSONAL_DATA', name);
    if (CONTACT_FIELD.test(name)) throw new AuditError('AUDIT.DIFF_PERSONAL_DATA', name);
    if (value === null) continue;
    if (name.endsWith('_token') && !VAULT_TOKEN.test(value)) {
      throw new AuditError('AUDIT.DIFF_PERSONAL_DATA', name);
    }
    if (name.endsWith('_minor') && !/^-?[0-9]+$/.test(value)) {
      throw new AuditError('AUDIT.DIFF_VALUE', name);
    }
    if (!TYPED_BY_NAME.test(name) && (EMAIL.test(value) || TEN_DIGITS.test(value))) {
      throw new AuditError('AUDIT.DIFF_PERSONAL_DATA', name);
    }
  }
}

function add(out: Record<string, string | null>, path: string, value: unknown): void {
  if (value === null || value === undefined) out[path] = null;
  else if (typeof value === 'string') out[path] = value;
  else if (typeof value === 'boolean' || typeof value === 'bigint') out[path] = value.toString();
  else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new AuditError('AUDIT.DIFF_VALUE', path);
    out[path] = value.toString();
  } else if (value instanceof Date) out[path] = value.toISOString().replace('Z', '000Z');
  else if (Array.isArray(value)) {
    value.forEach((item, index) => {
      add(out, `${path}.${index.toString()}`, item);
    });
  } else if (typeof value === 'object' && isPlain(value)) {
    for (const [key, field] of Object.entries(value)) add(out, `${path}.${key}`, field);
  } else throw new AuditError('AUDIT.DIFF_VALUE', path);
}

function isPlain(value: object): value is Record<string, unknown> {
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
