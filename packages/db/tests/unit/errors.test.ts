import { describe, expect, it } from '@jest/globals';
import { constraintOf, guardCode, isRetryable, refusedBy, sqlState } from '../../src/index.js';

describe('errors that did not come from PostgreSQL', () => {
  it.each([new Error('x'), Object.assign(new Error('x'), { code: '40001' }), '40001', null, {}])(
    'are never read as one: %p',
    (error) => {
      expect(sqlState(error)).toBeUndefined();
      expect(constraintOf(error)).toBeUndefined();
      expect(guardCode(error)).toBeUndefined();
      expect(isRetryable(error)).toBe(false);
      expect(refusedBy(error, 'outbox', 'pk')).toBe(false);
    },
  );
});
