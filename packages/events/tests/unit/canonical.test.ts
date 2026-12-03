import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { canonicalRecord, chainHash } from '../../src/index.js';

const hex = (fields: Parameters<typeof canonicalRecord>[0]) =>
  canonicalRecord(fields).toString('hex');

describe('the canonical form (DM-00 §13)', () => {
  it('joins, ends, and marks presence', () => {
    expect(hex(['a', null, ''])).toBe('0161' + '1f' + '00' + '1f' + '01' + '1e');
    expect(hex([])).toBe('1e');
  });

  it('tells null from the empty text', () => {
    expect(hex([null])).not.toBe(hex(['']));
  });

  it('is NFC, UTF-8', () => {
    // ā as one character, and as a with a combining macron.
    expect(hex([String.fromCodePoint(0x101)])).toBe(hex([String.fromCodePoint(0x61, 0x304)]));
    expect(hex([String.fromCodePoint(0x101)])).toBe('01c4811e');
  });

  it('writes numbers, booleans and instants one way', () => {
    expect(canonicalRecord([7, 12n, true, new Date('2026-12-03T10:00:00.5Z')]).toString()).toBe(
      ['7', '12', 'true', '2026-12-03T10:00:00.500000Z']
        .map((text) => String.fromCharCode(1) + text)
        .join(String.fromCharCode(0x1f)) + String.fromCharCode(0x1e),
    );
  });

  it('chains: the previous hash comes first, and a first link has none', () => {
    const first = chainHash(null, ['x']);
    expect(first).toEqual(
      createHash('sha256')
        .update(canonicalRecord(['x']))
        .digest(),
    );
    const second = chainHash(first, ['y']);
    expect(second).toEqual(
      createHash('sha256')
        .update(Buffer.concat([first, canonicalRecord(['y'])]))
        .digest(),
    );
    expect(chainHash(null, ['y'])).not.toEqual(second);
  });
});
