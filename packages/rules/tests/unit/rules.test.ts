import { describe, expect, it } from '@jest/globals';
import { RuleError, parsePin, pinOf } from '../../src/index.js';

describe('pins', () => {
  const version = {
    ruleVersionId: '019fb970-b840-7000-8000-000000000001',
    ruleSet: 'pricing.bands',
    versionNo: 2,
    effectiveFrom: new Date(),
    effectiveTo: null,
    body: {},
  };

  it('name the version, its set and its number', () => {
    expect(pinOf(version)).toEqual({
      ruleVersionId: version.ruleVersionId,
      ruleSet: 'pricing.bands',
      versionNo: 2,
      text: 'pricing.bands@2',
    });
    expect(parsePin('pricing.bands@2')).toEqual({ ruleSet: 'pricing.bands', versionNo: 2 });
    expect(parsePin('qc.checklist.kangra@11').ruleSet).toBe('qc.checklist.kangra');
  });

  it.each([
    'pricing.bands',
    'pricing.bands@',
    'pricing.bands@0',
    'pricing.bands@01',
    'bands@1',
    '@1',
    'a.b@1\n',
  ])('refuse %p', (text) => {
    expect(() => parsePin(text)).toThrow(RuleError);
  });
});
