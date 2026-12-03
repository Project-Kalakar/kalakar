import { describe, expect, it } from '@jest/globals';
import { switchEngaged, type Queryable } from '../../src/index.js';

const answering = (rows: unknown[]) =>
  ({ query: () => Promise.resolve({ rows }) }) as unknown as Queryable;

describe('switchEngaged', () => {
  it('is disengaged only by an explicit false', async () => {
    expect(await switchEngaged(answering([{ engaged: false }]), 'k')).toBe(false);
    for (const rows of [
      [],
      [{}],
      [{ engaged: null }],
      [{ engaged: 'false' }],
      [{ engaged: true }],
    ]) {
      expect(await switchEngaged(answering(rows), 'k')).toBe(true);
    }
  });

  it('throws when it cannot read, so the guarded action does not happen', async () => {
    const down = { query: () => Promise.reject(new Error('down')) } as unknown as Queryable;
    await expect(switchEngaged(down, 'k')).rejects.toThrow('down');
  });
});
