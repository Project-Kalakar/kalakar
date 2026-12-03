import { createHash } from 'node:crypto';
import { rfc3339 } from './envelope.js';

/** A field of a canonical record, in the document's fixed order (DM-00 §13). */
export type CanonicalField = string | number | bigint | boolean | Date | null;

const NULL = Buffer.from([0x00]);
const PRESENT = Buffer.from([0x01]);
const UNIT = Buffer.from([0x1f]);
const RECORD = Buffer.from([0x1e]);

/**
 * The bytes two programs agree on for one record: UTF-8 in NFC, a presence byte so that null and
 * the empty text differ, fields joined by 0x1F and the record ended by 0x1E.
 */
export function canonicalRecord(fields: readonly CanonicalField[]): Buffer {
  const parts: Buffer[] = [];
  fields.forEach((field, index) => {
    if (index > 0) parts.push(UNIT);
    if (field === null) parts.push(NULL);
    else {
      const text = field instanceof Date ? rfc3339(field) : field.toString();
      parts.push(PRESENT, Buffer.from(text.normalize('NFC'), 'utf8'));
    }
  });
  parts.push(RECORD);
  return Buffer.concat(parts);
}

/** One link of a hash chain: SHA-256 of the previous hash, when there is one, and the record. */
export function chainHash(previous: Buffer | null, fields: readonly CanonicalField[]): Buffer {
  const hash = createHash('sha256');
  if (previous !== null) hash.update(previous);
  return hash.update(canonicalRecord(fields)).digest();
}
