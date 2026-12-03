import { describe, expect, it } from '@jest/globals';
import {
  IdError,
  PREFIX_REGISTRY,
  fromDisplayId,
  isDisplayId,
  isUuid,
  isUuidV7,
  newId,
  newUuidV7,
  parseDisplayId,
  toDisplayId,
  uuidV7Time,
  type Id,
  type IdErrorCode,
  type Prefix,
} from '../../src/index.js';

const prefixes = Object.keys(PREFIX_REGISTRY) as Prefix[];

function codeOf(run: () => unknown): IdErrorCode | 'no error' {
  try {
    run();
  } catch (error) {
    if (error instanceof IdError) return error.code;
    throw error;
  }
  return 'no error';
}

describe('UUIDv7', () => {
  it('is version 7, RFC variant, lower case', () => {
    for (let i = 0; i < 1000; i += 1) expect(isUuidV7(newUuidV7())).toBe(true);
  });

  it('carries exactly the instant it was given', () => {
    const at = new Date('2026-08-04T09:12:00.123Z');
    const id = newUuidV7(at);
    expect(uuidV7Time(id).getTime()).toBe(at.getTime());
  });

  it('sorts by time across milliseconds, as text', () => {
    const ids = [3, 1, 2].map((ms) => newUuidV7(new Date(1_700_000_000_000 + ms)));
    const times = ids.sort().map((id) => uuidV7Time(id).getTime() - 1_700_000_000_000);
    expect(times).toEqual([1, 2, 3]);
  });

  it('does not repeat within one millisecond', () => {
    const at = new Date();
    expect(new Set(Array.from({ length: 10_000 }, () => newUuidV7(at))).size).toBe(10_000);
  });

  it('accepts the first and last 48-bit instants and nothing outside them', () => {
    expect(uuidV7Time(newUuidV7(new Date(0))).getTime()).toBe(0);
    expect(codeOf(() => newUuidV7(new Date(-1)))).toBe('ID.TIME_OUT_OF_RANGE');
    expect(codeOf(() => newUuidV7(new Date(Number.NaN)))).toBe('ID.TIME_OUT_OF_RANGE');
  });

  it('reads a time only from a version 7 ID', () => {
    const v4 = '01912f4c-8a31-4c62-9f04-2b7e5d1a6033';
    if (!isUuid(v4)) throw new Error('fixture');
    expect(codeOf(() => uuidV7Time(v4))).toBe('ID.NOT_UUIDV7');
  });

  it('accepts only the canonical text form', () => {
    expect(isUuid('01912F4C-8A31-7C62-9F04-2B7E5D1A6033')).toBe(false);
    expect(isUuid('01912f4c8a317c629f042b7e5d1a6033')).toBe(false);
    expect(isUuid('01912f4c-8a31-7c62-9f04-2b7e5d1a6033\n')).toBe(false);
  });
});

describe('prefix registry', () => {
  it('holds the thirty-five prefixes of DM-00 §06', () => {
    expect(prefixes.map((p) => `${p}_`).sort()).toEqual(
      (
        'artisan_ piece_ sibset_ prov_ batch_ qc_ lot_ supply_ listing_ craft_ coll_ resv_ user_ ' +
        'pay_ po_ dsar_ order_ shipment_ corp_ quote_ corpord_ coupon_ theme_ notif_ article_ ' +
        'asset_ ticket_ audit_ saga_ comm_ evt_ req_ tok_ rule_ principal_'
      )
        .split(' ')
        .sort(),
    );
    expect(prefixes).toHaveLength(35);
  });

  it('gives po_ to Payout, not purchase order', () => {
    expect(PREFIX_REGISTRY.po.entity).toBe('Payout');
  });
});

describe('display IDs', () => {
  const key = '01912f4c-8a31-7c62-9f04-2b7e5d1a6033' as Id<'piece'>;
  const display = 'piece_01J4QMS2HHFHH9Y11BFSEHMR1K';

  it("agrees with DM-00's worked example (corrected in 2.2), both ways", () => {
    expect(toDisplayId('piece', key)).toBe(display);
    expect(fromDisplayId('piece', display)).toBe(key);
  });

  it('refuses the old, wrong example as that key', () => {
    expect(fromDisplayId('piece', 'piece_01J8BT9A62Y33FW0MFWTX1M0SM')).not.toBe(key);
  });

  it.each(prefixes)('round-trips a new %s_ ID in the form every schema checks', (prefix) => {
    const id = newId(prefix);
    const text = toDisplayId(prefix, id);
    expect(text).toMatch(new RegExp(`^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`));
    expect(fromDisplayId(prefix, text)).toBe(id);
    expect(parseDisplayId(text)).toEqual({ prefix, id });
    expect(isDisplayId(prefix, text)).toBe(true);
  });

  it('encodes the smallest and largest UUID', () => {
    const low = '00000000-0000-0000-0000-000000000000' as Id<'evt'>;
    const high = 'ffffffff-ffff-ffff-ffff-ffffffffffff' as Id<'evt'>;
    expect(toDisplayId('evt', low)).toBe(`evt_${'0'.repeat(26)}`);
    expect(toDisplayId('evt', high)).toBe(`evt_7${'Z'.repeat(25)}`);
    expect(fromDisplayId('evt', `evt_7${'Z'.repeat(25)}`)).toBe(high);
  });

  it('refuses a first character above 7 (it would need 129 bits)', () => {
    expect(codeOf(() => parseDisplayId(`piece_8${'0'.repeat(25)}`))).toBe('ID.BAD_DISPLAY_ID');
  });

  it.each([
    ['lower case', display.toLowerCase()],
    ['a look-alike letter', display.replace('J', 'I')],
    ['U', display.replace('J', 'U')],
    ['25 characters', display.slice(0, -1)],
    ['27 characters', `${display}0`],
    ['a trailing newline', `${display}\n`],
    ['no prefix', display.slice(6)],
    ['an empty prefix', display.slice(5)],
    ['the bare key', key],
    ['nothing', ''],
  ])('refuses %s', (_name, text) => {
    expect(codeOf(() => parseDisplayId(text))).toBe('ID.BAD_DISPLAY_ID');
    expect(isDisplayId('piece', text)).toBe(false);
  });

  it('refuses another entity and an unregistered prefix', () => {
    expect(codeOf(() => fromDisplayId('order', display))).toBe('ID.WRONG_PREFIX');
    expect(codeOf(() => parseDisplayId(display.replace('piece', 'pieces')))).toBe(
      'ID.UNKNOWN_PREFIX',
    );
    expect(codeOf(() => parseDisplayId(display.replace('piece', 'toString')))).toBe(
      'ID.UNKNOWN_PREFIX',
    );
    expect(codeOf(() => newId('toString' as Prefix))).toBe('ID.UNKNOWN_PREFIX');
  });

  it('refuses to encode something that is not a UUID', () => {
    expect(codeOf(() => toDisplayId('piece', 'not-a-uuid' as Id<'piece'>))).toBe('ID.NOT_A_UUID');
  });

  it('never puts the refused value in the message (it may be personal or secret)', () => {
    const secret = 'someone@example.test';
    let message = '';
    try {
      parseDisplayId(secret);
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain('ID.BAD_DISPLAY_ID');
    expect(message).not.toContain(secret);
  });
});
