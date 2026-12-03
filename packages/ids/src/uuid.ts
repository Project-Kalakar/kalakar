import { randomBytes } from 'node:crypto';
import { IdError } from './errors.js';

declare const uuidBrand: unique symbol;

/** A UUID in its canonical lower-case text form. */
export type Uuid = string & { readonly [uuidBrand]: true };

const UUID_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID_V7_TEXT = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const MAX_MS = 2 ** 48 - 1;

export function isUuid(text: string): text is Uuid {
  return UUID_TEXT.test(text);
}

export function isUuidV7(text: string): text is Uuid {
  return UUID_V7_TEXT.test(text);
}

/**
 * Mints a UUIDv7 (RFC 9562): a 48-bit Unix millisecond, then 74 random bits.
 *
 * DM-00 §06: the application mints every key, before any write; never a database default. The
 * millisecond is exactly the instant given, never moved ahead to force an order within one
 * millisecond, because DM-17 compares an audit key's millisecond with the instant it records.
 */
export function newUuidV7(at: Date = new Date()): Uuid {
  const ms = at.getTime();
  if (!Number.isInteger(ms) || ms < 0 || ms > MAX_MS) throw new IdError('ID.TIME_OUT_OF_RANGE');
  const bytes = randomBytes(16);
  bytes.writeUIntBE(ms, 0, 6);
  bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x70, 6);
  bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
  return bytesToUuid(bytes);
}

/** The instant in a UUIDv7's leading 48 bits. */
export function uuidV7Time(id: Uuid): Date {
  if (!isUuidV7(id)) throw new IdError('ID.NOT_UUIDV7');
  return new Date(Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16));
}

export function uuidToBigInt(id: Uuid): bigint {
  if (!isUuid(id)) throw new IdError('ID.NOT_A_UUID');
  return BigInt(`0x${id.replaceAll('-', '')}`);
}

export function bigIntToUuid(value: bigint): Uuid {
  if (value < 0n || value >> 128n !== 0n) throw new IdError('ID.NOT_A_UUID');
  return hexToUuid(value.toString(16).padStart(32, '0'));
}

function bytesToUuid(bytes: Buffer): Uuid {
  return hexToUuid(bytes.toString('hex'));
}

function hexToUuid(hex: string): Uuid {
  const parts = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20)];
  return `${parts.join('-')}-${hex.slice(20)}` as Uuid;
}
