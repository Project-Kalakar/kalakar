import { describe, expect, it } from '@jest/globals';
import { newId, toDisplayId } from '@kalakar/ids';
import {
  SAGA_ENGINES,
  canMove,
  isTerminal,
  reasonFits,
  sagaRefOf,
  stepKeyOf,
  type SagaStatus,
} from '../../src/index.js';

const STATUSES: readonly SagaStatus[] = [
  'running',
  'awaiting',
  'compensating',
  'completed',
  'failed',
  'abandoned',
];

describe('the status machine (DM-18 §05, figure 05.1)', () => {
  it('has exactly the twelve edges the schema seeds', () => {
    const edges = STATUSES.flatMap((from) =>
      STATUSES.filter((to) => canMove(from, to)).map((to) => `${from}>${to}`),
    );
    expect(edges.toSorted()).toEqual(
      [
        'running>awaiting',
        'running>compensating',
        'running>completed',
        'running>failed',
        'running>abandoned',
        'awaiting>running',
        'awaiting>compensating',
        'awaiting>failed',
        'awaiting>abandoned',
        'compensating>running',
        'compensating>failed',
        'compensating>abandoned',
      ].toSorted(),
    );
  });

  it('has three terminals with no edge out', () => {
    expect(STATUSES.filter(isTerminal)).toEqual(['completed', 'failed', 'abandoned']);
    for (const from of STATUSES.filter(isTerminal)) {
      expect(STATUSES.some((to) => canMove(from, to))).toBe(false);
    }
  });

  it('never moves a status to itself', () => {
    for (const status of STATUSES) expect(canMove(status, status)).toBe(false);
  });
});

describe('derived names', () => {
  it('names a saga by its own ID, as saga_ and the Crockford encoding', () => {
    const id = newId('saga', new Date('2026-12-01T00:00:00Z'));
    expect(sagaRefOf(id)).toBe(toDisplayId('saga', id));
    expect(sagaRefOf(id)).toMatch(/^saga_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
  });

  it('derives a step key from the saga, the step and the attempt, never at random', () => {
    expect(stepKeyOf('saga_01ABC', 'execute_transfer', 2)).toBe('saga_01ABC:execute_transfer:2');
  });
});

describe("each engine's own namespace", () => {
  it('lists the four engines that run sagas, with their reason namespaces and principals', () => {
    expect(SAGA_ENGINES).toEqual({
      'ENG-01': { namespace: 'FULFIL', principal: 'eng_order' },
      'ENG-02': { namespace: 'CORPFLOW', principal: 'eng_corporate' },
      'ENG-05': { namespace: 'PAYOUT', principal: 'eng_payout' },
      'ENG-06': { namespace: 'COMM', principal: 'eng_commission' },
    });
  });

  it("takes a saga's reason only in the engine's namespace", () => {
    expect(reasonFits('ENG-05', 'PAYOUT.RESERVE_SHORT')).toBe(true);
    expect(reasonFits('ENG-05', 'FULFIL.QC_FAILED')).toBe(false);
    expect(reasonFits('ENG-05', 'PAYOUT.reserve')).toBe(false);
    expect(reasonFits('ENG-05', 'PAYOUT.')).toBe(false);
    expect(reasonFits('ENG-01', 'FULFIL.QC_FAILED')).toBe(true);
  });
});
