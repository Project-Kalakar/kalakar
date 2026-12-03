import { describe, expect, it } from '@jest/globals';
import { MongoServerError } from 'mongodb';
import { refusalOf } from '../../src/index.js';

const names = { listing: ['listing_shape', 'listing_slug_format', 'listing_status_vocabulary'] };
const server = (body: Record<string, unknown>) => new MongoServerError({ message: 'x', ...body });
const validation = (positions: unknown[]) =>
  server({
    code: 121,
    errInfo: {
      details: {
        operatorName: '$and',
        clausesNotSatisfied: positions.map((index) => ({
          index,
          details: { consideredValue: 'secret' },
        })),
      },
    },
  });

describe('refusalOf', () => {
  it('names every failing clause, and no value', () => {
    const refusal = refusalOf(validation([0, 2]), 'listing', names);
    expect(refusal).toEqual({
      kind: 'clause',
      collection: 'listing',
      clauses: ['listing_shape', 'listing_status_vocabulary'],
    });
    expect(JSON.stringify(refusal)).not.toContain('secret');
  });

  it('gives a position it has no name for, rather than a wrong name', () => {
    expect(refusalOf(validation([7]), 'listing', names)).toMatchObject({ clauses: ['listing#7'] });
    expect(refusalOf(validation([0]), 'toString', names)).toMatchObject({
      clauses: ['toString#0'],
    });
  });

  it('survives an unexpected report', () => {
    expect(refusalOf(server({ code: 121 }), 'listing', names)).toMatchObject({ clauses: [] });
    expect(refusalOf(validation(['0']), 'listing', names)).toMatchObject({ clauses: [] });
  });

  it('names a unique index and a grant', () => {
    const message =
      'E11000 duplicate key error collection: k.listing index: listing_slug_once dup key: { slug: "secret" }';
    const unique = refusalOf(server({ code: 11000, message }), 'listing', names);
    expect(unique).toEqual({ kind: 'unique', collection: 'listing', index: 'listing_slug_once' });
    expect(refusalOf(server({ code: 13 }), 'listing', names)).toEqual({
      kind: 'grant',
      collection: 'listing',
    });
  });

  it.each([
    new Error('x'),
    Object.assign(new Error('x'), { code: 121 }),
    null,
    server({ code: 50 }),
  ])('is undefined for any other error', (error) => {
    expect(refusalOf(error, 'listing', names)).toBeUndefined();
  });
});
