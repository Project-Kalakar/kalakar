import { describe, expect, it } from '@jest/globals';
import {
  checkSymbol,
  mintReference,
  readReference,
  referenceHolds,
  type Draw,
} from '../../src/domain/reference.js';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** A draw that plays back the symbols it is given, and counts what was asked of it. */
function scripted(symbols: string): Draw & { drawn: number } {
  let at = 0;
  const draw = ((max: number) => {
    expect(max).toBe(32);
    const value = ALPHABET.indexOf(symbols.charAt(at));
    at += 1;
    draw.drawn = at;
    return value;
  }) as Draw & { drawn: number };
  draw.drawn = 0;
  return draw;
}

describe('the verification reference (DM-07 §04)', () => {
  it("holds for the document's own worked example", () => {
    expect(referenceHolds('CQ31REXGRJ15')).toBe(true);
    expect(checkSymbol('CQ31REXGRJ1')).toBe('5');
  });

  it('is twelve symbols of one alphabet, each check holding, across many mints', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const reference = mintReference();
      expect(reference).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
      expect(reference).not.toMatch(/[ILOU]/);
      expect(referenceHolds(reference)).toBe(true);
      seen.add(reference);
    }
    expect(seen.size).toBe(500);
  });

  it('draws the body again when its check would fall outside base32', () => {
    // 00000000010 is worth 32, whose check is "*": not a base32 symbol, so drawn again.
    expect(checkSymbol('00000000010')).toBe('*');
    const draw = scripted('00000000010' + '00000000000');
    expect(mintReference(draw)).toBe('000000000000');
    expect(draw.drawn).toBe(22);
  });

  it('uses the five extra check symbols only modulo 37', () => {
    // Bodies worth 32 to 36.
    expect(['10', '11', '12', '13', '14'].map((end) => checkSymbol(`000000000${end}`))).toEqual([
      '*',
      '~',
      '$',
      '=',
      'U',
    ]);
    // 37 wraps to 0.
    expect(checkSymbol('00000000015')).toBe('0');
  });

  it('catches every single substitution and every adjacent transposition', () => {
    const reference = 'CQ31REXGRJ15';
    for (let at = 0; at < 12; at += 1) {
      for (const symbol of ALPHABET) {
        if (symbol === reference[at]) continue;
        const changed = reference.slice(0, at) + symbol + reference.slice(at + 1);
        expect([changed, referenceHolds(changed)]).toEqual([changed, false]);
      }
    }
    for (let at = 0; at < 11; at += 1) {
      if (reference[at] === reference[at + 1]) continue;
      const swapped =
        reference.slice(0, at) +
        reference.charAt(at + 1) +
        reference.charAt(at) +
        reference.slice(at + 2);
      expect([swapped, referenceHolds(swapped)]).toEqual([swapped, false]);
    }
  });

  it('reads what a person types: any case, spaces and hyphens, and the look-alikes', () => {
    expect(readReference('cq31-rexg rj15')).toBe('CQ31REXGRJ15');
    expect(readReference('  CQ31REXGRJ15 ')).toBe('CQ31REXGRJ15');
    // O is read as 0, I and L as 1 (Crockford's decoding).
    expect(readReference('CQ3IREXGRJ15')).toBe('CQ31REXGRJ15');
    expect(readReference('CQ3lREXGRJ15')).toBe('CQ31REXGRJ15');
    expect(readReference('OOOOOOOOOOOO')).toBe('000000000000');
    for (const wrong of ['CQ31REXGRJ16', 'CQ31REXGRJ1', 'CQ31REXGRJ155', 'CQ31UEXGRJ15', '', '*']) {
      expect([wrong, readReference(wrong)]).toEqual([wrong, null]);
    }
  });

  it('refuses a stored form that is not exactly twelve upper-case symbols', () => {
    expect(referenceHolds('cq31rexgrj15')).toBe(false);
    expect(referenceHolds('CQ31REXGRJ1*')).toBe(false);
    expect(() => checkSymbol('CQ31REXGRJU')).toThrow(RangeError);
  });
});
