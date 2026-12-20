import { describe, expect, it } from '@jest/globals';
import { newId, toDisplayId } from '@kalakar/ids';
import { z } from 'zod';
import {
  ALL_EVENTS,
  PublicProfileChanged,
  archivedForm,
  keyPrefixes,
  AuditRecorded,
  CATALOGUE,
  EventError,
  EventRegistry,
  TOPICS,
  buildEnvelope,
  checkAgainstCatalogue,
  defineEvent,
  eventRef,
  isTopic,
  parseEnvelope,
  type EnvelopeInput,
  type EventContext,
  type EventErrorCode,
} from '../../src/index.js';

const user = toDisplayId('user', newId('user'));
const piece = toDisplayId('piece', newId('piece'));
const context: EventContext = {
  actor: user,
  correlationId: toDisplayId('req', newId('req')),
  isSynthetic: true,
};
const input = (over: Partial<EnvelopeInput> = {}): EnvelopeInput => ({
  topic: 'kalakar.supply.piece.v1',
  eventType: 'PieceCreated',
  eventVersion: 1,
  aggregateType: 'piece',
  aggregateId: piece,
  payload: { note: 'synthetic' },
  context,
  ...over,
});
const recorded = (over: Record<string, unknown> = {}) => ({
  ...buildEnvelope(input()),
  recorded_at: '2026-08-05T06:40:11.284913Z',
  ...over,
});

function errorOf(run: () => unknown): EventError {
  try {
    run();
  } catch (error) {
    if (error instanceof EventError) return error;
    throw error;
  }
  throw new Error('no error');
}
const codeOf = (run: () => unknown): EventErrorCode => errorOf(run).code;

describe('the catalogue (DM-18 §13)', () => {
  it('has twenty topics and 108 original events plus the website enquiry, each event once', () => {
    const types = Object.values(CATALOGUE).flatMap((events) => Object.keys(events));
    expect(TOPICS).toHaveLength(20);
    expect(types.filter((type) => type !== 'GiftingEnquiryReceived')).toHaveLength(108);
    expect(types).toHaveLength(109);
    expect(new Set(types).size).toBe(109);
  });

  it("has the plan's topics and commission's (plan §B7)", () => {
    expect([...TOPICS].sort()).toEqual(
      [
        'kalakar.identity.user.v1',
        ...['artisan', 'piece', 'provenance', 'batch', 'hub', 'stock'].map(
          (t) => `kalakar.supply.${t}.v1`,
        ),
        ...['catalogue', 'availability', 'order', 'corporate', 'campaign', 'commission'].map(
          (t) => `kalakar.demand.${t}.v1`,
        ),
        ...['payment', 'payout'].map((t) => `kalakar.money.${t}.v1`),
        ...['privacy', 'media', 'notification', 'support', 'audit'].map(
          (t) => `kalakar.platform.${t}.v1`,
        ),
      ].sort(),
    );
    expect(isTopic('toString')).toBe(false);
  });

  it('refuses an event that is not listed, or on another topic, or wrongly keyed', () => {
    const order = toDisplayId('order', newId('order'));
    expect(codeOf(() => buildEnvelope(input({ eventType: 'PieceSold' })))).toBe(
      'EVENT.NOT_IN_CATALOGUE',
    );
    expect(codeOf(() => buildEnvelope(input({ eventType: 'OrderPaid' })))).toBe(
      'EVENT.NOT_IN_CATALOGUE',
    );
    expect(
      codeOf(() => {
        checkAgainstCatalogue('kalakar.supply.x.v1', 'PieceCreated', piece);
      }),
    ).toBe('EVENT.NOT_IN_CATALOGUE');
    expect(codeOf(() => buildEnvelope(input({ eventType: 'toString' })))).toBe(
      'EVENT.NOT_IN_CATALOGUE',
    );
    expect(codeOf(() => buildEnvelope(input({ aggregateId: order })))).toBe('EVENT.WRONG_KEY');
  });

  it('lets PostingRecorded be keyed by any aggregate (DM-03)', () => {
    expect(() => {
      checkAgainstCatalogue('kalakar.money.payout.v1', 'PostingRecorded', piece);
    }).not.toThrow();
  });
});

describe('the envelope (DM-00 §16)', () => {
  it('has exactly the sixteen fields once the database has stamped recorded_at', () => {
    expect(Object.keys(parseEnvelope(recorded())).sort()).toEqual(
      (
        'event_id event_type event_version aggregate_type aggregate_id occurred_at recorded_at ' +
        'client_occurred_at observation_confidence correlation_id causation_id actor ' +
        'on_behalf_of is_synthetic schema_version payload'
      )
        .split(' ')
        .sort(),
    );
  });

  it('does not let the application assign recorded_at', () => {
    expect(buildEnvelope(input())).not.toHaveProperty('recorded_at');
  });

  it('writes instants in UTC with six fractional digits', () => {
    const at = new Date('2026-08-04T14:42:00.005+05:30');
    expect(buildEnvelope(input({ occurredAt: at })).occurred_at).toBe(
      '2026-08-04T09:12:00.005000Z',
    );
  });

  it('names the causing event in the form DM-17 checks', () => {
    const cause = buildEnvelope(input());
    const effect = buildEnvelope(input({ context: { ...context, causedBy: cause } }));
    expect(effect.causation_id).toBe(eventRef(cause.event_id));
    expect(effect.causation_id).toMatch(/^evt_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    expect(buildEnvelope(input()).causation_id).toBeNull();
  });

  it('keeps unknown fields when reading: the envelope may gain optional ones', () => {
    expect(parseEnvelope(recorded({ added_later: 1 }))).toHaveProperty('added_later', 1);
  });

  it("accepts DM-00's own example", () => {
    expect(() =>
      parseEnvelope({
        event_id: '01912f51-2c07-7a19-b3d8-6e4419fa0c72',
        event_type: 'PieceReadyReported',
        event_version: 1,
        schema_version: 1,
        aggregate_type: 'piece',
        aggregate_id: 'piece_01J4QMS2HHFHH9Y11BFSEHMR1K',
        occurred_at: '2026-08-04T09:12:00.000000Z',
        recorded_at: '2026-08-05T06:40:11.284913Z',
        client_occurred_at: '2026-08-04T09:07:41.000000Z',
        observation_confidence: 'reported',
        correlation_id: 'req_01J8BTQ4C1',
        causation_id: null,
        actor: 'user_01KJPC3M68F90SRFJZ438RPZK4',
        on_behalf_of: 'artisan_01KFAV9WD0EBC8PR8EKX63MB8Q',
        is_synthetic: false,
        payload: { cluster_id: 'cluster_kullu' },
      }),
    ).not.toThrow();
  });

  it.each([
    ['a version 4 event_id', { event_id: '01912f51-2c07-4a19-b3d8-6e4419fa0c72' }],
    ['milliseconds only', { occurred_at: '2026-08-04T09:12:00.000Z' }],
    ['an offset', { occurred_at: '2026-08-04T09:12:00.000000+05:30' }],
    ['an impossible date', { recorded_at: '2026-13-04T09:12:00.000000Z' }],
    ['no actor', { actor: null }],
    ['a ten-character user', { actor: 'user_01KJPC3M68' }],
    ['an unnamed system', { actor: 'system' }],
    ['a raw key as aggregate', { aggregate_id: '01912f51-2c07-7a19-b3d8-6e4419fa0c72' }],
    ['a causation that is not evt_', { causation_id: '01912f51-2c07-7a19-b3d8-6e4419fa0c72' }],
    ['a third confidence', { observation_confidence: 'likely' }],
    ['a string for is_synthetic', { is_synthetic: 'false' }],
    ['an array payload', { payload: [] }],
    ['version 0', { event_version: 0 }],
  ])('refuses %s', (_name, over) => {
    expect(codeOf(() => parseEnvelope(recorded(over)))).toBe('EVENT.BAD_ENVELOPE');
  });

  it('refuses a missing field, for each of the sixteen', () => {
    for (const key of Object.keys(recorded())) {
      const rest = Object.fromEntries(Object.entries(recorded()).filter(([k]) => k !== key));
      expect(codeOf(() => parseEnvelope(rest))).toBe('EVENT.BAD_ENVELOPE');
    }
  });

  it('names the failing field, never its value', () => {
    const error = errorOf(() => parseEnvelope(recorded({ actor: 'someone@example.test' })));
    expect(error.message).toContain('actor');
    expect(error.message).not.toContain('example.test');
  });
});

describe('field-observed events (DM-00 §07)', () => {
  const ready = (over: Partial<EnvelopeInput> = {}) =>
    buildEnvelope(input({ eventType: 'PieceReadyReported', ...over }));
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

  it('are reported; everything else is confirmed', () => {
    expect(ready().observation_confidence).toBe('reported');
    expect(buildEnvelope(input()).observation_confidence).toBe('confirmed');
  });

  it('keep the device time within 72 hours', () => {
    expect(ready({ clientOccurredAt: hoursAgo(71.9) }).client_occurred_at).toMatch(/000Z$/);
    expect(ready().client_occurred_at).toBeNull();
  });

  it('are refused outside it, either way, and never clamped', () => {
    expect(codeOf(() => ready({ clientOccurredAt: hoursAgo(72.1) }))).toBe('EVENT.SKEW_EXCEEDED');
    expect(codeOf(() => ready({ clientOccurredAt: hoursAgo(-72.1) }))).toBe('EVENT.SKEW_EXCEEDED');
  });

  it('are the only ones that may carry a device time', () => {
    expect(codeOf(() => buildEnvelope(input({ clientOccurredAt: new Date() })))).toBe(
      'EVENT.BAD_ENVELOPE',
    );
  });
});

describe('event definitions', () => {
  const Created = defineEvent({
    topic: 'kalakar.supply.piece.v1',
    eventType: 'PieceCreated',
    eventVersion: 1,
    aggregateType: 'piece',
    payload: { craft: z.string(), note: z.string().optional(), size: z.int().default(1) },
  });
  const create = (payload: Record<string, unknown>) =>
    Created.create({ aggregateId: piece, payload: payload as { craft: string }, context });
  const asRead = (payload: Record<string, unknown>) => parseEnvelope({ ...recorded(), payload });

  it('writes exactly the schema, with defaults filled in', () => {
    expect(create({ craft: 'synthetic' }).payload).toEqual({ craft: 'synthetic', size: 1 });
  });

  it('refuses to write an unknown or missing field', () => {
    expect(codeOf(() => create({ craft: 'a', extra: 1 }))).toBe('EVENT.BAD_PAYLOAD');
    expect(codeOf(() => create({}))).toBe('EVENT.BAD_PAYLOAD');
  });

  it('reads an older message with the default, and a newer one without its new field', () => {
    expect(Created.read(asRead({ craft: 'a' }))).toEqual({ craft: 'a', size: 1 });
    expect(Created.read(asRead({ craft: 'a', added_later: true }))).toEqual({
      craft: 'a',
      size: 1,
    });
  });

  it('refuses another type, a bad payload, and a second definition', () => {
    expect(
      codeOf(() => Created.read(parseEnvelope({ ...recorded(), event_type: 'PieceListed' }))),
    ).toBe('EVENT.UNKNOWN_TYPE');
    expect(codeOf(() => Created.read(asRead({ craft: 5 })))).toBe('EVENT.BAD_PAYLOAD');
    const registry = new EventRegistry().add(AuditRecorded);
    expect(codeOf(() => registry.add(AuditRecorded))).toBe('EVENT.ALREADY_DEFINED');
    expect(codeOf(() => registry.get('PieceCreated'))).toBe('EVENT.UNKNOWN_TYPE');
  });

  it('refuses to define an event the catalogue does not have', () => {
    expect(
      codeOf(() =>
        defineEvent({
          topic: 'kalakar.supply.piece.v1',
          eventType: 'PieceBroken',
          eventVersion: 1,
          aggregateType: 'piece',
          payload: {},
        }),
      ),
    ).toBe('EVENT.NOT_IN_CATALOGUE');
  });

  it('has every definition listed under a catalogued type', () => {
    expect(ALL_EVENTS.all().map((d) => d.eventType)).toEqual([
      'AuditRecorded',
      'ConsentRecorded',
      'ConsentWithdrawn',
      'ErasureRequested',
      'ErasureCompleted',
      'ExportCompleted',
      'UserRegistered',
      'RoleGranted',
      'RoleRevoked',
      'MfaEnrolled',
      'InvitationAccepted',
      'StepUpPerformed',
      'ArtisanVerified',
      'AgreementSigned',
      'PublicProfileChanged',
      'PayoutRateChanged',
      'ArtisanStatusChanged',
      'ReliabilityRecomputed',
      'AssetApproved',
      'AssetRejected',
      'AssetWithdrawn',
      'PieceCreated',
      'PieceStateChanged',
      'PieceListed',
      'PieceRetired',
      'PieceLocationChanged',
      'PieceReadyReported',
      'VerificationReferenceMinted',
      'ProvenanceRecorded',
      'ListingPublished',
      'ListingUpdated',
      'ListingUnpublished',
      'CraftUpdated',
      'CollectionChanged',
      'BatchSealed',
      'BatchDispatched',
      'BatchArrived',
      'BatchReconciled',
      'DiscrepancyRaised',
      'ConsignmentStatusChanged',
      'ItemReceived',
      'QCPassed',
      'QCFailed',
      'ItemPacked',
      'ItemDispatched',
      'DamageRecorded',
      'InvoiceIssued',
      'CreditNoteIssued',
      'OrderDelivered',
      'OrderPlaced',
      'OrderCancelled',
      'PayoutScheduled',
      'PayoutReleased',
      'PayoutFailed',
      'ReserveShortfallForecast',
      'PostingRecorded',
      'NotificationQueued',
      'NotificationSent',
      'NotificationFailed',
      'PiecesReserved',
      'ReservationConfirmed',
      'ReservationExpired',
      'ReservationReleased',
      'ConfidenceChanged',
      'PaymentCaptured',
      'PaymentFailed',
      'RefundCompleted',
      'SettlementReconciled',
      'OrderPaid',
      'OrderClosed',
      'GiftingEnquiryReceived',
      'ReturnRequested',
      'ReturnReceived',
    ]);
    for (const { topic, eventType } of ALL_EVENTS.all()) {
      expect(keyPrefixes(topic, eventType)).toBeDefined();
    }
  });
});

describe('what the archive keeps (decision 0034)', () => {
  const maker = toDisplayId('artisan', newId('artisan'));
  const profile = {
    ...PublicProfileChanged.create({
      aggregateId: maker,
      context,
      payload: {
        public_display_name: 'Synthetic Maker',
        public_village: 'Synthetic village',
        public_story: 'Synthetic story',
      },
    }),
    recorded_at: '2026-12-04T06:40:11.284913Z',
  };

  it('leaves out the fields a person may take back, and keeps the rest of the event', () => {
    const kept = archivedForm(profile);
    expect(kept).toEqual({
      ...profile,
      payload: { public_display_name: null, public_village: null, public_story: null },
    });
    expect(JSON.stringify(kept)).not.toContain('Synthetic');
    // The event that is delivered is not the one that is changed.
    expect(profile.payload).toMatchObject({ public_display_name: 'Synthetic Maker' });
  });

  it('is still an event its consumers can read, as one with nothing shown', () => {
    expect(PublicProfileChanged.read(parseEnvelope(archivedForm(profile)))).toEqual({
      public_display_name: null,
      public_village: null,
      public_story: null,
    });
  });

  it("keeps version 2's sequence and reason, which name no one (decision 0060)", () => {
    const withdrawn = {
      ...PublicProfileChanged.create({
        aggregateId: maker,
        context,
        payload: {
          public_display_name: null,
          public_village: null,
          public_story: null,
          consent_seq: 4,
          withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
        },
      }),
      recorded_at: '2026-12-11T06:40:11.284913Z',
    };
    expect(withdrawn.event_version).toBe(2);
    expect(archivedForm(withdrawn).payload).toEqual({
      public_display_name: null,
      public_village: null,
      public_story: null,
      consent_seq: 4,
      withheld_reason: 'PRIVACY.CONSENT_WITHDRAWN',
    });
    expect(() =>
      PublicProfileChanged.create({
        aggregateId: maker,
        context,
        payload: {
          public_display_name: null,
          public_village: null,
          public_story: null,
          withheld_reason: 'PRIVACY.SOMETHING_ELSE' as 'PRIVACY.ERASED',
        },
      }),
    ).toThrow(EventError);
  });

  it('keeps every other event as it is, one it does not know included', () => {
    const plain = recorded();
    expect(archivedForm(plain)).toBe(plain);
  });

  it('can only leave out a field that may be null', () => {
    expect(
      codeOf(() =>
        defineEvent({
          topic: 'kalakar.supply.piece.v1',
          eventType: 'PieceCreated',
          eventVersion: 1,
          aggregateType: 'piece',
          payload: { note: z.string() },
          notArchived: ['note'],
        }),
      ),
    ).toBe('EVENT.BAD_PAYLOAD');
  });
});
