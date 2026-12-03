import { describe, expect, it } from '@jest/globals';
import type { Envelope } from '@kalakar/events';
import { Relay, archiveKey, formOf, istDay, parkedStatus } from '../../src/index.js';
import { merge } from '../../src/archive.js';
import { describe as describeError } from '../../src/relay.js';

const event = (id: string) =>
  ({ event_id: id, payload: { text: 'a\nb "quoted"' } }) as unknown as Envelope;

describe('merge', () => {
  it('adds one line per event and keeps what is there byte for byte', () => {
    const first = merge('', [event('1'), event('2')]);
    const second = merge(first, [event('2'), event('3'), event('3')]);
    expect(second.startsWith(first)).toBe(true);
    const ids = second
      .trimEnd()
      .split('\n')
      .map((line) => (JSON.parse(line) as Envelope).event_id);
    expect(ids).toEqual(['1', '2', '3']);
  });

  it('changes nothing when every event is there, so nothing is written', () => {
    const body = merge('', [event('1')]);
    expect(merge(body, [event('1')])).toBe(body);
  });

  it('starts a new line after an object that does not end with one', () => {
    expect(merge('{"event_id":"0"}', [event('1')]).split('\n')).toHaveLength(3);
  });

  it('keeps a public profile without what a maker may take back (decision 0034)', () => {
    const shown = {
      event_id: '1',
      event_type: 'PublicProfileChanged',
      payload: { public_display_name: 'Synthetic', public_village: null, public_story: null },
    } as unknown as Envelope;
    expect(merge('', [shown])).not.toContain('Synthetic');
  });

  it('refuses to build on a line it cannot read, rather than losing it', () => {
    expect(() => merge('{"event_id":\n', [event('1')])).toThrow();
    expect(() => merge('{}\n', [event('1')])).toThrow('without an event_id');
  });
});

describe('keys', () => {
  it('are one object per topic per India day (plan §B9)', () => {
    expect(archiveKey('kalakar.supply.piece.v1', istDay('2026-12-31T18:30:00.000000Z'))).toBe(
      'archive/kalakar.supply.piece.v1/2027-01-01.jsonl',
    );
  });
});

describe('last_error', () => {
  it('keeps kinds and codes, never a message', () => {
    const error = Object.assign(new Error('phone 9999999999 refused'), {
      code: '23514',
      constraint: 'outbox_topic',
      table: 'outbox',
      detail: 'Failing row contains (secret)',
    });
    expect(describeError(error)).toBe('Error code=23514 constraint=outbox_topic table=outbox');
    expect(describeError(new Error('KLK.SWITCH_RENAMED: secret'))).toBe('Error KLK.SWITCH_RENAMED');
    expect(describeError(Object.assign(new Error('x'), { code: 'a secret value' }))).toBe('Error');
    expect(describeError('secret')).toBe('unknown error');
  });
});

describe('forms', () => {
  it('park under different words', () => {
    expect(parkedStatus(formOf('kalakar_vault'))).toBe('failed');
    expect(parkedStatus(formOf('kalakar_order'))).toBe('parked');
  });
});

describe('Relay', () => {
  it('refuses the same group wired twice on one topic: the second would be deduplicated away', () => {
    const twice = {
      group: 'piece.synthetic',
      topic: 'kalakar.supply.piece.v1' as const,
      eventTypes: ['PieceCreated'],
      handle: () => Promise.resolve('handled' as const),
    };
    expect(
      () =>
        new Relay({
          sources: [],
          consumers: [twice, twice],
          archive: { append: () => Promise.resolve() },
        }),
    ).toThrow('wired twice');
  });
});
