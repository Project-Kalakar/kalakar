import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { rowHash, type HashedFields } from '../../src/domain/chain.js';

// DM-07 §06's set v1, written out again from the document: each field a presence byte then its
// UTF-8 (NFC) text, joined by 0x1F, ended by 0x1E; the predecessor's 32 bytes first when there is one.
const fields: HashedFields = {
  pieceId: '0192F4C8-A317-7C62-9F04-2B7E5D1A6033',
  chainSeq: 4,
  eventType: 'QualityCheckRecorded',
  reasonCode: 'QC.SYNTHETIC_PASS',
  actor: 'system:hub.qc',
  onBehalfOf: null,
  artisanId: '0192f4c8-a317-7c62-9f04-2b7e5d1a6034',
  craftId: '0192f4c8-a317-7c62-9f04-2b7e5d1a6035',
  artisanNameToken: null,
  assetRef: null,
  observationConfidence: 'confirmed',
  // A Kolkata instant: the canonical form is its UTC, six fractional digits.
  occurredAt: new Date('2026-08-04T14:42:00.005+05:30'),
};

function byHand(previous: Buffer | null): Buffer {
  const present = (text: string) => Buffer.concat([Buffer.from([1]), Buffer.from(text, 'utf8')]);
  const absent = Buffer.from([0]);
  const parts = [
    present('0192f4c8-a317-7c62-9f04-2b7e5d1a6033'),
    present('4'),
    present('QualityCheckRecorded'),
    present('QC.SYNTHETIC_PASS'),
    present('system:hub.qc'),
    absent,
    present('0192f4c8-a317-7c62-9f04-2b7e5d1a6034'),
    present('0192f4c8-a317-7c62-9f04-2b7e5d1a6035'),
    absent,
    absent,
    present('confirmed'),
    present('2026-08-04T09:12:00.005000Z'),
  ];
  const record = Buffer.concat([
    ...parts.flatMap((part, i) => (i === 0 ? [part] : [Buffer.from([0x1f]), part])),
    Buffer.from([0x1e]),
  ]);
  const hash = createHash('sha256');
  if (previous !== null) hash.update(previous);
  return hash.update(record).digest();
}

describe('the hashed field set v1 (DM-07 §06)', () => {
  it('is exactly the bytes the document describes, in its order, UUIDs in lower case', () => {
    expect(rowHash(null, fields)).toEqual(byHand(null));
    const previous = createHash('sha256').update('previous').digest();
    expect(rowHash(previous, fields)).toEqual(byHand(previous));
  });

  it('binds every one of the twelve fields, and tells null from the empty text', () => {
    const base = rowHash(null, fields);
    const changed: Partial<HashedFields>[] = [
      { pieceId: '0192f4c8-a317-7c62-9f04-2b7e5d1a6036' },
      { chainSeq: 5 },
      { eventType: 'DispatchedToBuyer' },
      { reasonCode: null },
      { reasonCode: '' },
      { actor: 'system:hub.other' },
      { onBehalfOf: 'artisan_0000000000000000000000000Z' },
      { artisanId: '0192f4c8-a317-7c62-9f04-2b7e5d1a6036' },
      { craftId: '0192f4c8-a317-7c62-9f04-2b7e5d1a6036' },
      { artisanNameToken: 'tok_00000000000000000000000000' },
      { assetRef: '0192f4c8-a317-7c62-9f04-2b7e5d1a6036' },
      { observationConfidence: 'reported' },
      { occurredAt: new Date(fields.occurredAt.getTime() + 1) },
    ];
    for (const change of changed) {
      expect([change, rowHash(null, { ...fields, ...change }).equals(base)]).toEqual([
        change,
        false,
      ]);
    }
    // Swapping two fields' values is a different record, not the same bytes in another order.
    expect(
      rowHash(null, { ...fields, artisanId: fields.craftId, craftId: fields.artisanId }).equals(
        base,
      ),
    ).toBe(false);
  });
});
