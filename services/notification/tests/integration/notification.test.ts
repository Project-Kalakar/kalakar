import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ContractRegistry,
  NOTIFICATION_INBOX,
  PAYMENT_RECIPIENT,
  NOTIFICATION_SUPPRESSION,
  PIECE_TRAVEL,
  VAULT,
  type NotificationInboxContract,
  type PieceTravelContract,
  type RunningModule,
  type SuppressionContract,
  type TravelPiece,
} from '@kalakar/contracts';
import {
  ArtisanStatusChanged,
  BatchSealed,
  ConsentRecorded,
  ConsentWithdrawn,
  DamageRecorded,
  DiscrepancyRaised,
  MfaEnrolled,
  PaymentFailed,
  InvoiceIssued,
  RefundCompleted,
  PayoutReleased,
  PayoutScheduled,
  QCFailed,
  UserRegistered,
  rfc3339,
  type Envelope,
  type EnvelopeDraft,
  type EventContext,
} from '@kalakar/events';
import { newId, newUuidV7, toDisplayId, type Uuid } from '@kalakar/ids';
import { createMongo, readClauseNames, type ServiceMongo } from '@kalakar/mongo';
import type { AccessRequest, Caller, Decision } from '@kalakar/permissions';
import { Personal, type Subject, type VaultContract } from '@kalakar/privacy';
import { startMongo, type TestMongo } from '@kalakar/testing';
import { tell, type Telling } from '../../src/application/births.js';
import { dispatch, receipt } from '../../src/application/dispatch.js';
import type {
  ChannelProvider,
  ContactReader,
  OutgoingMessage,
  ProviderAnswer,
} from '../../src/application/ports.js';
import type {
  AttemptDocument,
  NotificationDocument,
  RuleVersionDocument,
  TemplateDocument,
} from '../../src/application/store.js';
import {
  artisanEvents,
  batchEvents,
  consentMirror,
  hubEvents,
  payoutEvents,
  userEvents,
  type ConsumerDeps,
} from '../../src/events/consumers.js';
import { CLAUSES, NOTIFICATION } from '../../src/index.js';

// Notifications (tasks 2.37 to 2.40; DM-16). Every rule version, category, template and word here is
// a labelled sample: fixture values are not policy (DM-16 §04). No real message is sent: the
// providers and the contact reader are this file's own.

const MINUTE = 60_000;
const at = (iso: string) => new Date(iso);
/** Version 1 of the sample rule and its templates are in force from here. */
const RULE_FROM = at('2026-06-01T00:00:00.000Z');

const founderA = toDisplayId('user', newId('user'));
const founderB = toDisplayId('user', newId('user'));

let mongo: TestMongo | undefined;
const modules: RunningModule[] = [];
let root: ServiceMongo | undefined;
let app: ServiceMongo | undefined;
const db = () => {
  if (root === undefined) throw new Error('Expected the database');
  return root.db;
};
const appMongo = () => {
  if (app === undefined) throw new Error('Expected the database');
  return app;
};

// ── People: the vault's handles for them, and what SVC-03 says each piece's maker is ──────────────
interface Person {
  readonly subject: Subject;
  readonly principalId: Uuid;
}
const people = new Map<string, Person>();
const person = (type: Subject['type']): Person => {
  const made: Person = { subject: { type, ref: newUuidV7() }, principalId: newId('principal') };
  people.set(made.subject.ref, made);
  return made;
};
const artisanRef = (p: Person) => toDisplayId('artisan', p.subject.ref as never);
const pieces = new Map<string, Person>();
const pieceOf = (maker: Person) => {
  const ref = toDisplayId('piece', newId('piece'));
  pieces.set(ref, maker);
  return ref;
};

const vault: Pick<VaultContract, 'principalOf'> = {
  principalOf: (types, ref) => {
    const found = people.get(ref);
    return Promise.resolve(
      found === undefined || !types.includes(found.subject.type)
        ? null
        : { principalId: found.principalId, type: found.subject.type },
    );
  },
};
const travel: PieceTravelContract = {
  pieces: (refs) =>
    Promise.resolve(
      refs.flatMap((ref) => {
        const maker = pieces.get(ref);
        return maker === undefined
          ? []
          : [{ piece: ref, artisan: artisanRef(maker) } as TravelPiece];
      }),
    ),
  inVillage: () => Promise.resolve([]),
};

// ── The stand-ins for what does not exist yet: providers (2.33 to 2.35) and the vault's read ──────
const sent: (OutgoingMessage & { channel: string })[] = [];
const answers = new Map<string, ProviderAnswer[]>();
const provider = (channel: string): ChannelProvider => ({
  send: (message) => {
    sent.push({ ...message, channel });
    const queue = answers.get(channel) ?? [];
    return Promise.resolve(
      queue.shift() ?? { kind: 'accepted', providerMessageId: `sample-${newUuidV7()}` },
    );
  },
});
const providers = {
  whatsapp: provider('whatsapp'),
  sms: provider('sms'),
  email: provider('email'),
};
const PEPPER = 'sample-suppression-pepper';
const contactValue = (principalId: string, kind: string) =>
  kind === 'email' ? `p${principalId.slice(-8)}@example.test` : `+9190000${principalId.slice(-5)}`;
const digestOf = (value: string) => createHmac('sha256', PEPPER).update(value).digest();
const withheld = new Set<string>();
let vaultDown = false;
const contacts: ContactReader = {
  read: ({ principalId, kind }) => {
    if (vaultDown) return Promise.reject(new Error('vault unreachable'));
    if (withheld.has(principalId)) return Promise.resolve({ kind: 'withheld' });
    const value = contactValue(principalId, kind);
    return Promise.resolve({ kind: 'value', value: Personal.of(value), digest: digestOf(value) });
  },
};

const deps = (now: Date): ConsumerDeps => ({
  mongo: appMongo(),
  vault: () => vault as VaultContract,
  pieces: () => travel,
  now: () => now,
});
const dispatchAt = (now: Date, extra: Partial<Parameters<typeof dispatch>[0]> = {}) =>
  dispatch({ mongo: appMongo(), providers, contacts, now: () => now, ...extra });

// ── Events as the relay delivers them ─────────────────────────────────────────────────────────────
const context = (synthetic = true): EventContext => ({
  actor: toDisplayId('user', newId('user')),
  correlationId: toDisplayId('req', newId('req')),
  isSynthetic: synthetic,
});
const delivered = (draft: EnvelopeDraft): Envelope => ({
  ...draft,
  recorded_at: rfc3339(new Date()),
});

const qcFailed = (piece: string, synthetic = true) =>
  delivered(
    QCFailed.create({
      aggregateId: piece,
      payload: {
        piece_ref: piece,
        qc_ref: toDisplayId('qc', newId('qc')),
        attempt_no: 1,
        craft_ref: toDisplayId('craft', newId('craft')),
        checklist_version: 'qc.checklist.craft_sample@1',
        items_checked: 3,
        inspector: founderA,
        inspected_at: rfc3339(new Date()),
        reason_code: 'QC.SAMPLE_REASON',
        verdict: 'failed_major',
        findings: [
          { code: 'QC.SAMPLE_MINOR', severity: 'minor', item: 'finish' },
          { code: 'QC.SAMPLE_MAJOR', severity: 'major', item: 'joint' },
        ],
        photo_ref: null,
      },
      context: context(synthetic),
    }),
  );

const damaged = (piece: string) =>
  delivered(
    DamageRecorded.create({
      aggregateId: piece,
      payload: {
        piece_ref: piece,
        hub_ref: newUuidV7(),
        noticed_at: '2026-12-15T19:00:00.000Z', // 00:30 on the 16th in India
        batch_ref: null,
        line_ref: null,
        photo_ref: null,
      },
      context: context(),
    }),
  );

const scheduled = (maker: Person, amount = '250000') => {
  const piece = pieceOf(maker);
  return delivered(
    PayoutScheduled.create({
      aggregateId: toDisplayId('po', newId('po')),
      payload: {
        artisan_ref: artisanRef(maker),
        piece_ref: piece,
        order_ref: toDisplayId('order', newId('order')),
        currency_code: 'INR',
        amount_minor: amount,
        due_on: '2026-12-22',
      },
      context: context(),
    }),
  );
};

// ── The founders' sample rule version and templates, written as two founders would ────────────────
const CATEGORIES: RuleVersionDocument['categories'] = [
  {
    // DM-16 allows six categories. Payment and piece templates share
    // order_updates, each with its own recipient's sample channel chain.
    name: 'order_updates',
    purpose: 'transactional',
    is_urgent: false,
    allows_opt_out: false,
    chains: { buyer: ['email'], artisan: ['whatsapp', 'sms'] },
  },
  {
    name: 'account',
    purpose: 'transactional',
    is_urgent: true,
    allows_opt_out: false,
    chains: { staff: ['email'], buyer: ['email'], artisan: ['whatsapp', 'sms'] },
  },
  { name: 'desk', purpose: 'transactional', is_urgent: true, allows_opt_out: false, chains: {} },
  {
    name: 'payouts',
    purpose: 'transactional',
    is_urgent: false,
    allows_opt_out: false,
    throttle_window_seconds: 3600,
    chains: { artisan: ['whatsapp', 'sms'] },
  },
  {
    name: 'followup',
    purpose: 'lifecycle',
    is_urgent: false,
    allows_opt_out: true,
    chains: { buyer: ['email', 'sms'] },
  },
  {
    name: 'offers',
    purpose: 'marketing',
    is_urgent: false,
    allows_opt_out: true,
    chains: { buyer: ['email'] },
  },
];

async function approveRule(): Promise<void> {
  await db()
    .collection<RuleVersionDocument>('delivery_rule_version')
    .insertOne({
      _id: newUuidV7(RULE_FROM),
      rule_set: 'notification.delivery',
      version: 1,
      effective_from: RULE_FROM,
      categories: CATEGORIES,
      // 22:00 to 07:00 where the person is: a sample, not a recommendation (DM-16 §04).
      quiet_hours: { start_minute: 1320, end_minute: 420 },
      requested_by: founderA,
      approved_by: founderB,
      approved_at: RULE_FROM,
      is_synthetic: true,
    });
}

let templateClock = RULE_FROM.getTime();
async function approveTemplate(
  key: string,
  category: string,
  channel: TemplateDocument['channel'],
  locale: TemplateDocument['locale'],
  body: string,
  params: string[],
  later?: { readonly version: number; readonly at: Date },
): Promise<void> {
  const approvedAt = later?.at ?? new Date((templateClock += 1000));
  await db()
    .collection<TemplateDocument>('template_version')
    .insertOne({
      _id: newUuidV7(approvedAt),
      template_key: key,
      category,
      channel,
      locale,
      version: later?.version ?? 1,
      effective_from: approvedAt,
      is_withdrawn: false,
      body,
      params,
      preview: {
        previewed_by: founderB,
        previewed_at: new Date(approvedAt.getTime() - MINUTE),
        rendered_sha256: '0'.repeat(64),
      },
      authored_by: founderA,
      approved_by: founderB,
      approved_at: approvedAt,
      is_synthetic: true,
    });
}

async function approveTemplates(): Promise<void> {
  const every = async (
    key: string,
    category: string,
    locales: TemplateDocument['locale'][],
    channels: TemplateDocument['channel'][],
    body: string,
    params: string[],
  ) => {
    for (const channel of channels) {
      for (const locale of locales)
        await approveTemplate(key, category, channel, locale, body, params);
    }
  };
  await every(
    'hub.qc_failed',
    'order_updates',
    ['hi_IN', 'en_IN'],
    ['in_app', 'whatsapp', 'sms'],
    'नमूना (sample): {{piece}} — {{reason}}',
    ['piece', 'reason'],
  );
  await every(
    'hub.damage',
    'order_updates',
    ['hi_IN'],
    ['in_app', 'whatsapp', 'sms'],
    'Sample: {{piece}} damaged {{noticed_date}}',
    ['piece', 'noticed_date'],
  );
  await every(
    'batch.sealed',
    'order_updates',
    ['hi_IN'],
    ['in_app', 'whatsapp', 'sms'],
    'Sample: {{batch}} leaves {{departure_date}}',
    ['batch', 'departure_date'],
  );
  await every(
    'batch.discrepancy',
    'desk',
    ['en_IN'],
    ['in_app'],
    'Sample: {{batch}} has a discrepancy, {{reason}}',
    ['batch', 'reason'],
  );
  await every(
    'identity.mfa_enrolled',
    'account',
    ['en_IN'],
    ['in_app', 'email'],
    'Sample: a second factor was added to your account',
    [],
  );
  await every(
    'artisan.status_changed',
    'account',
    ['hi_IN'],
    ['in_app', 'whatsapp', 'sms'],
    'Sample: {{artisan}} status changed',
    ['artisan'],
  );
  await every(
    'payout.scheduled',
    'payouts',
    ['hi_IN'],
    ['in_app', 'whatsapp', 'sms'],
    'Sample: {{amount_minor}} paise for {{piece}} by {{due_date}}',
    ['piece', 'amount_minor', 'due_date'],
  );
  await every(
    'sample.followup',
    'followup',
    ['en_IN'],
    ['in_app', 'email', 'sms'],
    'Sample: caring for {{piece}}',
    ['piece'],
  );
  await every(
    'sample.offer',
    'offers',
    ['en_IN'],
    ['in_app', 'email'],
    'Sample: new pieces like {{piece}}',
    ['piece'],
  );
}

const notifications = (filter: Record<string, unknown> = {}) =>
  db()
    .collection<NotificationDocument>('notification')
    .find(filter)
    .sort({ created_at: 1 })
    .toArray();
const attemptsOf = (n: NotificationDocument) =>
  db().collection<AttemptDocument>('delivery_attempt').find({ notification_id: n._id }).toArray();
const outboxOf = (n: NotificationDocument) =>
  db()
    .collection('outbox')
    .find({ aggregate_id: toDisplayId('notif', n._id as never) })
    .sort({ aggregate_version: 1 })
    .toArray()
    .then((rows) =>
      rows.map((r) => ({
        type: r['event_type'] as string,
        version: r['aggregate_version'] as number,
        payload: (r['envelope'] as { payload: Record<string, unknown> }).payload,
      })),
    );
const forPerson = (p: Person) => notifications({ recipient_principal_id: p.principalId });
const one = async (p: Person) => {
  const found = await forPerson(p);
  expect(found).toHaveLength(1);
  const [n] = found;
  if (n === undefined) throw new Error('Expected a notification');
  return n;
};
const reload = async (n: NotificationDocument) => {
  const found = await db().collection<NotificationDocument>('notification').findOne({ _id: n._id });
  if (found === null) throw new Error('Expected the notification');
  return found;
};

beforeAll(async () => {
  mongo = await startMongo(['DM-16']);
  root = createMongo({ uri: mongo.rootUri, database: 'kalakar_notification' });
  app = createMongo({
    uri: mongo.appUri('DM-16', 'kalakar_notification'),
    database: 'kalakar_notification',
  });
}, 300_000);

afterAll(async () => {
  for (const running of modules) await running.stop?.();
  await app?.close();
  await root?.close();
  await mongo?.stop();
}, 120_000);

describe('the store (DM-16 §03)', () => {
  it('knows every clause name the live validators carry, in order', async () => {
    expect(await readClauseNames(db())).toEqual(CLAUSES);
  });
});

describe('before notification.delivery has a version, nobody is told (DM-16 §04, open item 1)', () => {
  it('writes nothing for an event, not even its dedup row, and says why', async () => {
    await approveTemplates();
    const maker = person('artisan');
    const alarms: unknown[] = [];
    const consumer = hubEvents({
      ...deps(at('2026-12-15T04:40:00.000Z')),
      alarm: (e, f) => alarms.push([e, f]),
    });
    expect(await consumer.handle(qcFailed(pieceOf(maker)))).toBe('handled');
    expect(await forPerson(maker)).toEqual([]);
    expect(await db().collection('processed_event').countDocuments()).toBe(0);
    expect(alarms).toEqual([
      ['notification-not-told', { event_type: 'QCFailed', why: 'no_rule_version', count: 1 }],
    ]);
    await approveRule();
  });
});

describe('an event becomes one notification per person (2.37, 2.40; DM-16 §07, §08)', () => {
  const morning = at('2026-12-15T04:40:00.000Z'); // 10:10 in India

  it('tells a maker their piece failed, with the reason it carries, in Hindi', async () => {
    const maker = person('artisan');
    const piece = pieceOf(maker);
    expect(await hubEvents(deps(morning)).handle(qcFailed(piece))).toBe('handled');
    const n = await one(maker);
    expect(n).toMatchObject({
      recipient_kind: 'artisan',
      category: 'order_updates',
      purpose: 'transactional',
      is_urgent: false,
      rule_version: 1,
      source_event_type: 'QCFailed',
      state: 'queued',
      chain: ['whatsapp', 'sms'],
      in_app: { template_key: 'hub.qc_failed', template_version: 1, locale: 'hi_IN' },
      params: [
        { name: 'piece', value: piece },
        { name: 'reason', value: 'QC.SAMPLE_REASON' },
      ],
      is_synthetic: true,
    });
    expect(n.dedup_key).toBe(`${n.source_event_id}/${maker.principalId}/order_updates`);
    expect(n.consent).toBeUndefined();
    // The event names no person: no recipient, no parameter (DM-16 O16).
    expect(await outboxOf(n)).toEqual([
      {
        type: 'NotificationQueued',
        version: 1,
        payload: {
          category: 'order_updates',
          recipient_kind: 'artisan',
          rule_version: 1,
          held: false,
          aggregate_version: 1,
        },
      },
    ]);
  });

  it('is one notification however often its event arrives, even with its dedup row lost', async () => {
    const maker = person('artisan');
    const event = qcFailed(pieceOf(maker));
    const consumer = hubEvents(deps(morning));
    expect(await consumer.handle(event)).toBe('handled');
    expect(await consumer.handle(event)).toBe('duplicate');
    await db().collection('processed_event').deleteOne({ event_id: event.event_id });
    expect(await consumer.handle(event)).toBe('duplicate');
    expect(await forPerson(maker)).toHaveLength(1);
  });

  it('tells each maker on a sealed batch once, however many of their pieces travel', async () => {
    const [one1, two] = [person('artisan'), person('artisan')];
    const batch = toDisplayId('batch', newId('batch'));
    const line = (piece: string) => ({
      line_ref: newUuidV7(),
      piece_ref: piece,
      line_kind: 'new_stock' as const,
    });
    const event = delivered(
      BatchSealed.create({
        aggregateId: batch,
        payload: {
          batch_ref: batch,
          cluster_ref: newUuidV7(),
          departure_date: '2026-12-16',
          line_count: 3,
          lines: [line(pieceOf(one1)), line(pieceOf(one1)), line(pieceOf(two))],
        },
        context: context(),
      }),
    );
    expect(await batchEvents(deps(morning)).handle(event)).toBe('handled');
    for (const maker of [one1, two]) {
      expect((await one(maker)).params).toEqual([
        { name: 'batch', value: batch },
        { name: 'departure_date', value: '2026-12-16' },
      ]);
    }
  });

  it("keeps a discrepancy in its owner's centre when the category has no channel for staff", async () => {
    const owner = person('staff');
    const batch = toDisplayId('batch', newId('batch'));
    const event = delivered(
      DiscrepancyRaised.create({
        aggregateId: batch,
        payload: {
          batch_ref: batch,
          discrepancy_ref: newUuidV7(),
          kind: 'missing',
          line_ref: newUuidV7(),
          piece_ref: toDisplayId('piece', newId('piece')),
          reason_code: 'DISC.SAMPLE',
          owner: toDisplayId('user', owner.subject.ref as never),
          sla_due_at: '2026-12-16T04:40:00.000Z',
        },
        context: context(),
      }),
    );
    expect(await batchEvents(deps(morning)).handle(event)).toBe('handled');
    const n = await one(owner);
    expect(n).toMatchObject({ state: 'in_app_only', reason_code: 'NOTIFY.NO_EXTERNAL_CHANNEL' });
    expect(n.chain).toBeUndefined();
    expect(await outboxOf(n)).toEqual([]);
  });

  it('holds a message until quiet hours end, unless its category is urgent', async () => {
    const night = at('2026-12-15T17:30:00.000Z'); // 23:00 in India
    const maker = person('artisan');
    expect(await hubEvents(deps(night)).handle(damaged(pieceOf(maker)))).toBe('handled');
    const held = await one(maker);
    expect(held).toMatchObject({
      state: 'held',
      chain: ['whatsapp', 'sms'],
      hold: { reason: 'quiet_hours', release_at: at('2026-12-16T01:30:00.000Z') }, // 07:00
      params: [
        { name: 'piece', value: held.params[0]?.value },
        { name: 'noticed_date', value: '2026-12-16' },
      ],
    });
    expect((await outboxOf(held))[0]?.payload['held']).toBe(true);

    const other = person('artisan');
    const status = delivered(
      ArtisanStatusChanged.create({
        aggregateId: artisanRef(other),
        payload: { status: 'paused', reason_code: null },
        context: context(),
      }),
    );
    expect(await artisanEvents(deps(night)).handle(status)).toBe('handled');
    expect(await one(other)).toMatchObject({
      state: 'queued',
      is_urgent: true,
      category: 'account',
    });
  });

  it('makes four payouts in an hour one message, each still in the centre (blueprint §10)', async () => {
    const maker = person('artisan');
    for (const [i, amount] of ['100', '200', '300', '400'].entries()) {
      const later = payoutEvents(deps(new Date(morning.getTime() + i * 1000)));
      expect(await later.handle(scheduled(maker, amount))).toBe('handled');
    }
    const [head, ...rest] = await forPerson(maker);
    expect(head).toMatchObject({
      state: 'held',
      hold: { reason: 'throttle', release_at: new Date(morning.getTime() + 60 * MINUTE) },
    });
    expect(rest.map((n) => [n.state, n.merged_into])).toEqual([
      ['merged', head?._id],
      ['merged', head?._id],
      ['merged', head?._id],
    ]);
    // Another maker's payouts are their own.
    const other = person('artisan');
    expect(await payoutEvents(deps(morning)).handle(scheduled(other))).toBe('handled');
    expect((await one(other)).state).toBe('held');
  });

  it('tells nobody what a template asks for that the event cannot give', async () => {
    const maker = person('artisan');
    const telling: Telling = {
      templateKey: 'hub.qc_failed',
      recipients: [{ principalId: maker.principalId, kind: 'artisan' }],
      available: { piece: pieceOf(maker) }, // no reason
    };
    const result = await tell(
      deps(morning),
      'notification.hub',
      QCFailed.topic,
      qcFailed(pieceOf(maker)),
      [telling],
    );
    expect(result).toEqual({ outcome: 'handled', notTold: ['parameter_missing'] });
    expect(await forPerson(maker)).toEqual([]);
  });

  it("never tells a real person under a test's rule version", async () => {
    const maker = person('artisan');
    expect(await hubEvents(deps(morning)).handle(qcFailed(pieceOf(maker), false))).toBe('handled');
    expect(await forPerson(maker)).toEqual([]);
  });

  it('tells nobody it cannot find, and someone it can once', async () => {
    const unknownPiece = toDisplayId('piece', newId('piece'));
    expect(await hubEvents(deps(morning)).handle(qcFailed(unknownPiece))).toBe('handled');
    expect(await notifications({ 'params.value': unknownPiece })).toEqual([]);
  });

  it("begins a person's choices at registration, once, and tells them of a second factor", async () => {
    const staff = person('staff');
    const user = toDisplayId('user', staff.subject.ref as never);
    const registered = delivered(
      UserRegistered.create({
        aggregateId: user,
        payload: {
          user_id: staff.subject.ref,
          user_kind: 'staff',
          email_token: null,
          phone_token: null,
          full_name_token: null,
        },
        context: context(),
      }),
    );
    const consumer = userEvents(deps(morning));
    expect(await consumer.handle(registered)).toBe('handled');
    expect(await consumer.handle(registered)).toBe('duplicate');
    const preference = await db()
      .collection('channel_preference')
      .findOne({ _id: staff.principalId });
    expect(preference).toMatchObject({
      recipient_kind: 'staff',
      locale: 'en_IN',
      timezone: 'Asia/Kolkata',
      opted_out_categories: [],
      version: 1,
    });
    const enrolled = delivered(
      MfaEnrolled.create({
        aggregateId: user,
        payload: { user_id: staff.subject.ref, factor_kind: 'totp', label: 'Sample phone' },
        context: context(),
      }),
    );
    expect(await consumer.handle(enrolled)).toBe('handled');
    expect(await one(staff)).toMatchObject({
      category: 'account',
      chain: ['email'],
      in_app: { template_key: 'identity.mfa_enrolled', locale: 'en_IN' },
      params: [],
    });
  });
});

describe('consent and suppression, before every send (2.38; DM-16 §06)', () => {
  // A day after the births above: their chains start here, and end at the next section's hour.
  const morning = at('2026-12-16T05:00:00.000Z');
  const consent = (who: Person, purpose: string, seq: number, withdrawn = false) => {
    const def = withdrawn ? ConsentWithdrawn : ConsentRecorded;
    return delivered(
      def.create({
        aggregateId: toDisplayId('principal', who.principalId as never),
        payload: {
          principal_id: who.principalId,
          subject_type: who.subject.type,
          subject_ref: who.subject.ref,
          purpose_code: purpose,
          notice_version: 1,
          channel: 'web',
          consent_seq: seq,
        },
        context: context(),
      }),
    );
  };
  const mirrorOf = (who: Person, purpose: string) =>
    db()
      .collection('consent_mirror')
      .findOne({ _id: `${who.principalId}.${purpose}` as never });
  const telling = (who: Person, templateKey: string): Telling => ({
    templateKey,
    recipients: [{ principalId: who.principalId, kind: who.subject.type }],
    available: { piece: toDisplayId('piece', newId('piece')) },
  });
  const say = (who: Person, templateKey: string, now = morning) =>
    tell(
      deps(now),
      'notification.hub',
      QCFailed.topic,
      qcFailed(toDisplayId('piece', newId('piece'))),
      [telling(who, templateKey)],
    );

  it("mirrors the vault's decision, newest sequence first, and ignores other purposes", async () => {
    const buyer = person('buyer');
    const mirror = consentMirror({ mongo: appMongo() });
    expect(await mirror.handle(consent(buyer, 'lifecycle', 1))).toBe('handled');
    expect(await mirrorOf(buyer, 'lifecycle')).toMatchObject({
      decision: 'granted',
      vault_consent_seq: 1,
    });
    expect(await mirror.handle(consent(buyer, 'lifecycle', 3, true))).toBe('handled');
    // Sequence 2 arrives after 3: late, and changes nothing (DM-16 R22).
    expect(await mirror.handle(consent(buyer, 'lifecycle', 2))).toBe('handled');
    expect(await mirrorOf(buyer, 'lifecycle')).toMatchObject({
      decision: 'withdrawn',
      vault_consent_seq: 3,
    });
    const other = consent(buyer, 'platform_display', 4);
    expect(await mirror.handle(other)).toBe('handled');
    expect(
      await db().collection('processed_event').countDocuments({ event_id: other.event_id }),
    ).toBe(0);
  });

  it('queues lifecycle and marketing only for someone who said yes, and pins when', async () => {
    const buyer = person('buyer');
    expect(await say(buyer, 'sample.followup')).toEqual({
      outcome: 'handled',
      notTold: ['no_consent'],
    });
    await consentMirror({ mongo: appMongo() }).handle(consent(buyer, 'lifecycle', 5));
    expect((await say(buyer, 'sample.followup')).notTold).toEqual([]);
    expect(await one(buyer)).toMatchObject({
      purpose: 'lifecycle',
      consent: { vault_consent_seq: 5 },
      state: 'queued',
    });
  });

  it('keeps a message in the centre only for someone who opted out of a refusable category', async () => {
    const buyer = person('buyer');
    await consentMirror({ mongo: appMongo() }).handle(consent(buyer, 'marketing', 1));
    await db()
      .collection('channel_preference')
      .insertOne({
        _id: buyer.principalId as never,
        recipient_kind: 'buyer',
        locale: 'en_IN',
        timezone: 'Asia/Dubai',
        opted_out_categories: ['offers', 'account'],
        version: 1,
        updated_at: morning,
      });
    await say(buyer, 'sample.offer');
    expect(await one(buyer)).toMatchObject({
      state: 'in_app_only',
      reason_code: 'NOTIFY.OPTED_OUT',
    });
    // A transactional category cannot be opted out of (DM-16 I15): it goes.
    const enrolled = delivered(
      MfaEnrolled.create({
        aggregateId: toDisplayId('user', buyer.subject.ref as never),
        payload: { user_id: buyer.subject.ref, factor_kind: 'totp', label: 'Sample' },
        context: context(),
      }),
    );
    await userEvents(deps(new Date(morning.getTime() + 1000))).handle(enrolled);
    expect((await forPerson(buyer)).map((n) => n.state)).toEqual(['in_app_only', 'queued']);
    // The claim to have opted out of a transactional category is what DM-16 I15 names each night.
    await db()
      .collection('channel_preference')
      .updateOne({ _id: buyer.principalId }, { $set: { opted_out_categories: ['offers'] } });
  });

  it('reads consent again before sending, and sends nothing once it is withdrawn', async () => {
    const buyer = person('buyer');
    const mirror = consentMirror({ mongo: appMongo() });
    await mirror.handle(consent(buyer, 'lifecycle', 1));
    await say(buyer, 'sample.followup');
    await mirror.handle(consent(buyer, 'lifecycle', 2, true));
    await dispatchAt(morning);
    const n = await one(buyer);
    expect(n.state).toBe('dispatching');
    expect(await attemptsOf(n)).toEqual([]);
    expect(sent.filter((m) => m.sendKey.startsWith(n._id))).toEqual([]);
    // Nothing went, so the hour's ops flag is true.
    await dispatchAt(new Date(morning.getTime() + 60 * MINUTE));
    expect((await reload(n)).state).toBe('escalated');
  });

  it('records an erased person as digests beside nothing, once, and never markets to them', async () => {
    const buyer = person('buyer');
    const email = contactValue(buyer.principalId, 'email');
    const requestRef = toDisplayId('dsar', newId('dsar'));
    const record = (await startedModule()).suppression;
    await record.recordErasure({
      requestRef,
      contacts: [{ kind: 'email', digest: digestOf(email) }],
    });
    await record.recordErasure({
      requestRef,
      contacts: [{ kind: 'email', digest: digestOf(email) }],
    });
    const entries = await db()
      .collection('suppression_entry')
      .find({ digest: digestOf(email).toString('hex') })
      .toArray();
    expect(entries).toHaveLength(1);
    expect(Object.keys(entries[0] ?? {}).sort()).toEqual(
      [
        '_id',
        'contact_kind',
        'digest',
        'dsar_ref',
        'pepper',
        'reason_code',
        'recorded_at',
        'recorded_by',
      ].sort(),
    );
    expect(entries[0]).toMatchObject({
      contact_kind: 'email',
      reason_code: 'NOTIFY.PRINCIPAL_ERASED',
      dsar_ref: requestRef,
      recorded_by: 'system:notification.suppression_recorder',
    });

    await consentMirror({ mongo: appMongo() }).handle(consent(buyer, 'marketing', 1));
    await say(buyer, 'sample.offer');
    await dispatchAt(morning);
    const offer = await one(buyer);
    expect(await attemptsOf(offer)).toMatchObject([
      {
        channel: 'email',
        state: 'failed',
        reason_code: 'NOTIFY.SUPPRESSED',
        suppression_checked: true,
      },
    ]);
    // A receipt is owed to whoever bought: suppression blocks lifecycle and marketing only.
    const before = sent.length;
    const later = new Date(morning.getTime() + MINUTE);
    await userEvents(deps(later)).handle(
      delivered(
        MfaEnrolled.create({
          aggregateId: toDisplayId('user', buyer.subject.ref as never),
          payload: { user_id: buyer.subject.ref, factor_kind: 'totp', label: 'Sample' },
          context: context(),
        }),
      ),
    );
    await dispatchAt(later);
    const [, receiptOwed] = await forPerson(buyer);
    if (receiptOwed === undefined) throw new Error('Expected the second notification');
    expect(await attemptsOf(receiptOwed)).toMatchObject([
      { channel: 'email', state: 'accepted', suppression_checked: false },
    ]);
    expect(
      sent
        .slice(before)
        .filter((m) => m.sendKey.startsWith(receiptOwed._id))
        .map((m) => m.to.reveal()),
    ).toEqual([email]);
  });

  it('refuses a malformed command, and records nothing', async () => {
    const record = (await startedModule()).suppression;
    await expect(
      record.recordErasure({ requestRef: 'not-a-request', contacts: [] }),
    ).rejects.toMatchObject({ code: 'NOTIFY.BAD_REQUEST' });
    await expect(
      record.recordErasure({
        requestRef: toDisplayId('dsar', newId('dsar')),
        contacts: [{ kind: 'phone', digest: Buffer.alloc(16) }],
      }),
    ).rejects.toMatchObject({ code: 'NOTIFY.BAD_REQUEST' });
  });
});

describe('the chain: sent once, never silently dropped (2.37; DM-16 §07, §08)', () => {
  // Each test 75 minutes after the last, from 09:26 in India and all in the day, outside the
  // sample's quiet hours: every chain before it has had its hour.
  let started = at('2026-12-17T02:41:00.000Z');
  beforeEach(() => {
    started = new Date(started.getTime() + 75 * MINUTE);
  });
  const plus = (minutes: number) => new Date(started.getTime() + minutes * MINUTE);
  const failedLater = async (attempt: AttemptDocument | undefined) => {
    if (attempt?.provider_message_id === undefined) throw new Error('Expected an accepted attempt');
    await receipt(
      { mongo: appMongo(), now: () => plus(1) },
      {
        channel: attempt.channel,
        providerMessageId: attempt.provider_message_id,
        outcome: { kind: 'failed', code: 'NOTIFY.UNDELIVERABLE' },
      },
    );
  };
  const queuedFor = async () => {
    const maker = person('artisan');
    await hubEvents(deps(plus(-1))).handle(qcFailed(pieceOf(maker)));
    return { maker, n: await one(maker) };
  };

  it('walks the worked example: WhatsApp undeliverable, SMS at the tenth minute, delivered', async () => {
    const { maker, n } = await queuedFor();
    await dispatchAt(started);
    const dispatching = await reload(n);
    expect(dispatching).toMatchObject({
      state: 'dispatching',
      chain_started_at: started,
      sms_due_at: plus(10),
      ops_flag_due_at: plus(60),
    });
    expect(dispatching.hold).toBeUndefined();
    const [whatsapp] = await attemptsOf(n);
    expect(whatsapp).toMatchObject({
      channel: 'whatsapp',
      state: 'accepted',
      send_key: `${n._id}/whatsapp/hub.qc_failed@1`,
      tries: 1,
      locale: 'hi_IN',
      suppression_checked: false,
    });
    const message = sent.find((m) => m.sendKey === whatsapp?.send_key);
    expect(message?.text).toBe(`नमूना (sample): ${n.params[0]?.value ?? ''} — QC.SAMPLE_REASON`);
    expect(message?.to.reveal()).toBe(contactValue(maker.principalId, 'phone'));

    await failedLater(whatsapp);
    // WhatsApp failed at 10:12; the SMS still waits for the tenth minute (DM-16 §07's example).
    await dispatchAt(plus(4));
    expect((await attemptsOf(n)).map((a) => a.channel)).toEqual(['whatsapp']);
    await dispatchAt(plus(10));
    const sms = (await attemptsOf(n)).find((a) => a.channel === 'sms');
    expect(sms).toMatchObject({ state: 'accepted', send_key: `${n._id}/sms/hub.qc_failed@1` });
    if (sms?.provider_message_id === undefined) throw new Error('Expected the SMS');
    await receipt(
      { mongo: appMongo(), now: () => plus(11) },
      {
        channel: 'sms',
        providerMessageId: sms.provider_message_id,
        outcome: { kind: 'delivered', at: plus(11) },
      },
    );
    expect(await reload(n)).toMatchObject({
      state: 'delivered',
      delivered_channel: 'sms',
      delivered_at: plus(11),
    });
    expect((await outboxOf(n)).map((e) => [e.type, e.version, e.payload])).toEqual([
      ['NotificationQueued', 1, expect.anything()],
      [
        'NotificationSent',
        3,
        {
          category: 'order_updates',
          recipient_kind: 'artisan',
          channel: 'sms',
          aggregate_version: 3,
        },
      ],
    ]);
    // A delivered chain goes no further.
    await dispatchAt(plus(70));
    expect((await reload(n)).state).toBe('delivered');
  });

  it('sends the SMS at the tenth minute even while WhatsApp still waits for its receipt', async () => {
    const { n } = await queuedFor();
    await dispatchAt(started);
    await dispatchAt(plus(9));
    expect((await attemptsOf(n)).map((a) => a.channel)).toEqual(['whatsapp']);
    await dispatchAt(plus(10));
    expect((await attemptsOf(n)).map((a) => [a.channel, a.state])).toEqual([
      ['whatsapp', 'accepted'],
      ['sms', 'accepted'],
    ]);
  });

  it('tries a send that may have gone again under the same key, and the provider sends once', async () => {
    const { n } = await queuedFor();
    answers.set('whatsapp', [{ kind: 'transient' }]);
    await dispatchAt(started);
    const [waiting] = await attemptsOf(n);
    expect(waiting).toMatchObject({ state: 'sending', tries: 1, next_try_at: plus(1) });
    await dispatchAt(new Date(started.getTime() + 30_000));
    expect((await attemptsOf(n))[0]?.tries).toBe(1);
    await dispatchAt(plus(1));
    const [again] = await attemptsOf(n);
    expect(again).toMatchObject({ state: 'accepted', tries: 2 });
    expect(again?.next_try_at).toBeUndefined();
    const keys = sent.filter((m) => m.sendKey === again?.send_key);
    expect(keys).toHaveLength(2);
  });

  it('makes one attempt when two dispatchers take the same step at once', async () => {
    const { n } = await queuedFor();
    await Promise.all([dispatchAt(started), dispatchAt(started)]);
    expect((await attemptsOf(n)).filter((a) => a.channel === 'whatsapp')).toHaveLength(1);
  });

  it('flags a chain that reached nobody at the hour, never before (blueprint §10)', async () => {
    const { n } = await queuedFor();
    answers.set('whatsapp', [{ kind: 'refused', code: 'NOTIFY.UNDELIVERABLE' }]);
    answers.set('sms', [{ kind: 'refused', code: 'NOTIFY.PROVIDER_REJECTED' }]);
    await dispatchAt(started);
    await dispatchAt(plus(10));
    await dispatchAt(plus(59));
    expect((await reload(n)).state).toBe('dispatching');
    await dispatchAt(plus(60));
    expect(await reload(n)).toMatchObject({
      state: 'escalated',
      ops_flagged_at: plus(60),
      reason_code: 'NOTIFY.CHAIN_EXHAUSTED',
    });
    expect((await outboxOf(n)).at(-1)).toMatchObject({
      type: 'NotificationFailed',
      payload: {
        category: 'order_updates',
        recipient_kind: 'artisan',
        channels_tried: ['whatsapp', 'sms'],
        reason_code: 'NOTIFY.CHAIN_EXHAUSTED',
      },
    });
  });

  it('escalates at the hour when no provider exists, having tried nothing (the host today)', async () => {
    const { n } = await queuedFor();
    const before = sent.length;
    await dispatchAt(started, { providers: {} });
    await dispatchAt(plus(60), { providers: {} });
    expect((await reload(n)).state).toBe('escalated');
    expect(await attemptsOf(n)).toEqual([]);
    expect((await outboxOf(n)).at(-1)?.payload['channels_tried']).toEqual([]);
    expect(sent.length).toBe(before);
  });

  it("records the vault's refusal as withheld, and waits when the vault cannot be reached", async () => {
    const { maker, n } = await queuedFor();
    vaultDown = true;
    try {
      await dispatchAt(started);
      expect(await attemptsOf(n)).toEqual([]);
    } finally {
      vaultDown = false;
    }
    withheld.add(maker.principalId);
    await dispatchAt(plus(1));
    expect(await attemptsOf(n)).toMatchObject([
      { channel: 'whatsapp', state: 'failed', reason_code: 'NOTIFY.CONTACT_WITHHELD' },
    ]);
  });

  it('reports a message the database refuses, and goes on with the others', async () => {
    const { n } = await queuedFor();
    const { n: poison } = await queuedFor();
    // A version at the top of a 32-bit integer is valid; the next one is not (DM-16 N55's shape).
    await db()
      .collection<NotificationDocument>('notification')
      .updateOne({ _id: poison._id }, { $set: { version: 2_147_483_647 } });
    const alarms: unknown[] = [];
    await dispatchAt(started, { alarm: (event, fields) => alarms.push([event, fields]) });
    expect((await reload(n)).state).toBe('dispatching');
    expect((await reload(poison)).state).toBe('queued');
    expect(alarms).toContainEqual([
      'notification-dispatch-refused',
      { state: 'queued', rules: 'notification_shape' },
    ]);
    // Its chain never started, so nothing a night job would call waiting needs it: it is left.
    await db()
      .collection('notification')
      .updateOne({ _id: poison._id as never }, { $set: { version: 1 } });
  });

  it('starts a held message when its release comes, and a throttled head sends once', async () => {
    const maker = person('artisan');
    const morning = started;
    for (const [i, amount] of ['100', '200'].entries()) {
      await payoutEvents(deps(new Date(morning.getTime() + i * 1000))).handle(
        scheduled(maker, amount),
      );
    }
    const [head] = await forPerson(maker);
    if (head === undefined) throw new Error('Expected the head');
    await dispatchAt(new Date(morning.getTime() + 59 * MINUTE));
    expect((await reload(head)).state).toBe('held');
    await dispatchAt(new Date(morning.getTime() + 60 * MINUTE));
    expect((await forPerson(maker)).map((n) => n.state)).toEqual(['dispatching', 'merged']);
    expect((await attemptsOf(head)).map((a) => a.channel)).toEqual(['whatsapp']);
  });
});

describe('what fault batch V found (decision 0084)', () => {
  // Each test 61 minutes after the last, from 08:01 in India, so every chain before it has had its hour
  // and every test is in the day, outside the sample's quiet hours.
  let base = at('2026-12-19T01:30:00.000Z');
  beforeEach(() => {
    base = new Date(base.getTime() + 61 * MINUTE);
  });
  const plus = (minutes: number) => new Date(base.getTime() + minutes * MINUTE);
  const consentOf = (who: Person, purpose: string, seq: number, withdrawn = false) =>
    delivered(
      (withdrawn ? ConsentWithdrawn : ConsentRecorded).create({
        aggregateId: toDisplayId('principal', who.principalId as never),
        payload: {
          principal_id: who.principalId,
          subject_type: who.subject.type,
          subject_ref: who.subject.ref,
          purpose_code: purpose,
          notice_version: 1,
          channel: 'web',
          consent_seq: seq,
        },
        context: context(),
      }),
    );
  const mirror = (event: Envelope) => consentMirror({ mongo: appMongo() }).handle(event);
  const sayTo = (who: Person, templateKey: string, now: Date, synthetic = true) => {
    const event = qcFailed(toDisplayId('piece', newId('piece')), synthetic);
    return tell(deps(now), 'notification.hub', QCFailed.topic, event, [
      {
        templateKey,
        recipients: [{ principalId: who.principalId, kind: who.subject.type }],
        available: { piece: toDisplayId('piece', newId('piece')), reason: 'QC.SAMPLE_REASON' },
      },
    ]).then((result) => ({ ...result, event }));
  };
  const alarmsOf = () => {
    const raised: [string, Readonly<Record<string, string | number>>][] = [];
    return {
      raised,
      alarm: (e: string, f: Readonly<Record<string, string | number>>) => raised.push([e, f]),
    };
  };

  it('queues nothing for someone whose consent was withdrawn (V07)', async () => {
    const buyer = person('buyer');
    await mirror(consentOf(buyer, 'lifecycle', 1));
    await mirror(consentOf(buyer, 'lifecycle', 2, true));
    expect((await sayTo(buyer, 'sample.followup', plus(0))).notTold).toEqual(['no_consent']);
    expect(await forPerson(buyer)).toEqual([]);
  });

  it('says why: no version for a real person, nor before the first was approved (V49, V50)', async () => {
    const maker = person('artisan');
    expect((await sayTo(maker, 'hub.qc_failed', plus(0), false)).notTold).toEqual([
      'no_rule_version',
    ]);
    expect((await sayTo(maker, 'hub.qc_failed', at('2026-05-01T00:00:00.000Z'))).notTold).toEqual([
      'no_rule_version',
    ]);
  });

  it("writes the event's dedup row with the notification (V19)", async () => {
    const maker = person('artisan');
    const { event } = await sayTo(maker, 'hub.qc_failed', plus(0));
    expect(
      await db().collection('processed_event').find({ event_id: event.event_id }).toArray(),
    ).toMatchObject([{ consumer_group: 'notification.hub', topic: QCFailed.topic }]);
  });

  it('holds a throttle that would end in quiet hours until they end (V13)', async () => {
    const maker = person('artisan');
    const evening = at('2026-12-19T16:15:00.000Z'); // 21:45 in India: the window ends at 22:45
    await payoutEvents(deps(evening)).handle(scheduled(maker));
    expect((await one(maker)).hold).toEqual({
      reason: 'throttle',
      release_at: at('2026-12-20T01:30:00.000Z'), // 07:00
    });
  });

  it('sends the next channel of an email-led chain only once the one before has failed (V26)', async () => {
    const buyer = person('buyer');
    await mirror(consentOf(buyer, 'lifecycle', 1));
    await sayTo(buyer, 'sample.followup', plus(0));
    await dispatchAt(plus(1));
    await dispatchAt(plus(20));
    expect((await attemptsOf(await one(buyer))).map((a) => [a.channel, a.state])).toEqual([
      ['email', 'accepted'],
    ]);
  });

  it('goes straight to the next channel when there is no provider for one (V28)', async () => {
    const buyer = person('buyer');
    await mirror(consentOf(buyer, 'lifecycle', 1));
    await sayTo(buyer, 'sample.followup', plus(0));
    await dispatchAt(plus(1), { providers: { sms: providers.sms } });
    expect((await attemptsOf(await one(buyer))).map((a) => a.channel)).toEqual(['sms']);
  });

  it("never sends a channel's words that belong to another category (V29)", async () => {
    await approveTemplate(
      'sample.mismatch',
      'order_updates',
      'in_app',
      'hi_IN',
      'Sample: {{piece}}',
      ['piece'],
    );
    await approveTemplate('sample.mismatch', 'payouts', 'whatsapp', 'hi_IN', 'Sample: {{piece}}', [
      'piece',
    ]);
    await approveTemplate('sample.mismatch', 'order_updates', 'sms', 'hi_IN', 'Sample: {{piece}}', [
      'piece',
    ]);
    const maker = person('artisan');
    await sayTo(maker, 'sample.mismatch', plus(0));
    const watched = alarmsOf();
    await dispatchAt(plus(1), { alarm: watched.alarm });
    expect(await attemptsOf(await one(maker))).toEqual([]);
    expect(watched.raised).toContainEqual(['notification-no-words', { channel: 'whatsapp' }]);
    await dispatchAt(plus(11));
    expect((await attemptsOf(await one(maker))).map((a) => a.channel)).toEqual(['sms']);
  });

  it('raises nothing when two dispatchers meet on one send (V37)', async () => {
    const maker = person('artisan');
    await hubEvents(deps(plus(0))).handle(qcFailed(pieceOf(maker)));
    const watched = alarmsOf();
    await Promise.all([
      dispatchAt(plus(1), { alarm: watched.alarm }),
      dispatchAt(plus(1), { alarm: watched.alarm }),
    ]);
    // Earlier tests' chains reach their hour here; a refusal is what must not be raised.
    expect(watched.raised.filter(([event]) => event === 'notification-dispatch-refused')).toEqual(
      [],
    );
    expect(await attemptsOf(await one(maker))).toHaveLength(1);
  });

  it('finishes a delivery whose notification was left behind (V42)', async () => {
    const maker = person('artisan');
    await hubEvents(deps(plus(0))).handle(qcFailed(pieceOf(maker)));
    await dispatchAt(plus(1));
    const n = await one(maker);
    const [attempt] = await attemptsOf(n);
    if (attempt === undefined) throw new Error('Expected an attempt');
    // The receipt was recorded on the attempt, and the process stopped before the notification moved.
    await db()
      .collection<AttemptDocument>('delivery_attempt')
      .updateOne(
        { _id: attempt._id },
        {
          $set: {
            state: 'delivered',
            delivered_at: plus(2),
            version: attempt.version + 1,
            updated_at: plus(2),
          },
        },
      );
    await dispatchAt(plus(3));
    expect(await reload(n)).toMatchObject({
      state: 'delivered',
      delivered_channel: 'whatsapp',
      delivered_at: plus(2),
    });
    expect((await outboxOf(n)).at(-1)?.type).toBe('NotificationSent');
  });

  it('keeps a receipt to its acceptance, and records it once (V43, V44, V48)', async () => {
    const maker = person('artisan');
    await hubEvents(deps(plus(0))).handle(qcFailed(pieceOf(maker)));
    answers.set('whatsapp', [{ kind: 'accepted', providerMessageId: 'sample-wa-reference' }]);
    await dispatchAt(plus(1));
    const n = await one(maker);
    expect((await attemptsOf(n))[0]?.provider_message_id).toBe('sample-wa-reference');
    const told = (when: Date) =>
      receipt(
        { mongo: appMongo(), now: () => plus(4) },
        {
          channel: 'whatsapp',
          providerMessageId: 'sample-wa-reference',
          outcome: { kind: 'delivered', at: when },
        },
      );
    await told(plus(0)); // a provider's clock behind ours
    const [once] = await attemptsOf(n);
    expect(once).toMatchObject({ state: 'delivered', delivered_at: plus(1) });
    await told(plus(5));
    expect((await attemptsOf(n))[0]).toEqual(once);
    expect(await reload(n)).toMatchObject({ state: 'delivered', delivered_at: plus(1) });
  });

  it('leaves a message alone while the clock is behind its last change (V45, V46)', async () => {
    const early = person('artisan');
    await hubEvents(deps(plus(1))).handle(qcFailed(pieceOf(early)));
    const watched = alarmsOf();
    await dispatchAt(plus(0), { alarm: watched.alarm });
    expect((await one(early)).state).toBe('queued');
    expect(watched.raised).toEqual([]);

    const ahead = person('artisan');
    await hubEvents(deps(plus(0))).handle(qcFailed(pieceOf(ahead)));
    await dispatchAt(plus(10), { providers: {} });
    expect((await one(ahead)).state).toBe('dispatching');
    await dispatchAt(plus(5));
    expect(await attemptsOf(await one(ahead))).toEqual([]);
  });

  it('uses the newest words approved by then, and not words still to come (V51, V52)', async () => {
    const words = (version: number, when: Date) =>
      approveTemplate(
        'sample.versions',
        'order_updates',
        'in_app',
        'hi_IN',
        `Sample ${version.toString()}: {{piece}}`,
        ['piece'],
        { version, at: when },
      );
    await words(1, at('2026-06-02T00:00:00.000Z'));
    await words(2, at('2026-12-01T00:00:00.000Z'));
    await words(3, at('2027-06-01T00:00:00.000Z'));
    const maker = person('artisan');
    await sayTo(maker, 'sample.versions', plus(0));
    expect((await one(maker)).in_app.template_version).toBe(2);
  });

  it('tells a payout by its own figures and dates (V74, V75)', async () => {
    await approveTemplate(
      'payout.released',
      'payouts',
      'in_app',
      'hi_IN',
      'Sample: {{amount_minor}} paise for {{payout}} on {{released_date}}',
      ['payout', 'amount_minor', 'released_date'],
    );
    const due = person('artisan');
    await payoutEvents(deps(plus(0))).handle(scheduled(due, '250000'));
    expect((await one(due)).params.slice(1)).toEqual([
      { name: 'amount_minor', value: '250000' },
      { name: 'due_date', value: '2026-12-22' },
    ]);
    const paid = person('artisan');
    const payout = toDisplayId('po', newId('po'));
    await payoutEvents(deps(plus(1))).handle(
      delivered(
        PayoutReleased.create({
          aggregateId: payout,
          payload: {
            artisan_ref: artisanRef(paid),
            piece_ref: pieceOf(paid),
            order_ref: toDisplayId('order', newId('order')),
            currency_code: 'INR',
            gross_minor: '260000',
            advance_netted_minor: '10000',
            net_minor: '250000',
            released_at: '2026-12-19T19:00:00.000Z', // the 20th in India
          },
          context: context(),
        }),
      ),
    );
    expect((await one(paid)).params).toEqual([
      { name: 'payout', value: payout },
      { name: 'amount_minor', value: '250000' },
      { name: 'released_date', value: '2026-12-20' },
    ]);
  });

  it('gives no account of the system choices, and raises nothing for one (V78)', async () => {
    const watched = alarmsOf();
    const system = newUuidV7();
    const event = delivered(
      UserRegistered.create({
        aggregateId: toDisplayId('user', system as never),
        payload: {
          user_id: system,
          user_kind: 'system',
          email_token: null,
          phone_token: null,
          full_name_token: null,
        },
        context: context(),
      }),
    );
    expect(await userEvents({ ...deps(plus(0)), alarm: watched.alarm }).handle(event)).toBe(
      'handled',
    );
    expect(watched.raised).toEqual([]);
    expect(
      await db().collection('processed_event').countDocuments({ event_id: event.event_id }),
    ).toBe(0);
  });

  it("offers a status change's reason to a template that shows it (V76)", async () => {
    await approveTemplate(
      'artisan.status_changed',
      'account',
      'in_app',
      'hi_IN',
      'Sample: {{artisan}} {{reason}}',
      ['artisan', 'reason'],
      { version: 2, at: at('2027-01-01T00:00:00.000Z') },
    );
    const later = at('2027-01-02T04:30:00.000Z');
    const changed = (who: Person, reason: string | null) =>
      artisanEvents(deps(later)).handle(
        delivered(
          ArtisanStatusChanged.create({
            aggregateId: artisanRef(who),
            payload: { status: 'paused', reason_code: reason },
            context: context(),
          }),
        ),
      );
    const told = person('artisan');
    await changed(told, 'ARTISAN.SAMPLE_REASON');
    expect((await one(told)).params).toEqual([
      { name: 'artisan', value: artisanRef(told) },
      { name: 'reason', value: 'ARTISAN.SAMPLE_REASON' },
    ]);
    const untold = person('artisan');
    await changed(untold, null);
    expect(await forPerson(untold)).toEqual([]);
  });
});

async function startedModule(paymentBuyer?: Person): Promise<{
  inbox: NotificationInboxContract;
  suppression: SuppressionContract;
  running: RunningModule;
}> {
  const contracts = new ContractRegistry();
  contracts.bind(VAULT, vault as VaultContract);
  contracts.bind(PIECE_TRAVEL, travel);
  if (paymentBuyer)
    contracts.bind(PAYMENT_RECIPIENT, {
      buyerFor: () => Promise.resolve(toDisplayId('user', paymentBuyer.subject.ref as never)),
    });
  contracts.bind(ACCESS, {
    evaluate: (request: AccessRequest) =>
      Promise.resolve<Decision>(
        request.caller.actor === denied
          ? { kind: 'deny', reason: 'ACCESS.NOT_HELD' }
          : {
              kind: 'permit',
              authority: {
                context: {
                  actor: request.caller.actor,
                  correlationId: request.caller.correlationId,
                  isSynthetic: true,
                },
                permissionUsed: request.permission,
                granted: { via: 'direct_grant' },
                elevation: { kind: 'none' },
              },
            },
      ),
  });
  const running = await NOTIFICATION.start({
    env: { NOTIFICATION_MONGODB_URI: mongo?.appUri('DM-16', 'kalakar_notification') ?? '' },
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  modules.push(running);
  return {
    inbox: contracts.resolve(NOTIFICATION_INBOX),
    suppression: contracts.resolve(NOTIFICATION_SUPPRESSION),
    running,
  };
}
let denied = '';

describe('the in-app centre (2.39; DM-16 §07)', () => {
  const callerOf = (who: Person): Caller => ({
    actor: toDisplayId('user', who.subject.ref as never),
    sessionId: newUuidV7(),
    onBehalfOf: null,
    correlationId: toDisplayId('req', newId('req')),
  });

  it('keeps payment events off on the unupgraded DM-16 1.2 database', async () => {
    const previous = await startMongo(['DM-16'], { notificationVersion: '1.2' });
    try {
      const contracts = new ContractRegistry();
      const running = await NOTIFICATION.start({
        env: { NOTIFICATION_MONGODB_URI: previous.appUri('DM-16', 'kalakar_notification') },
        contracts,
        provide: (token, implementation) => {
          contracts.bind(token, implementation);
        },
      });
      try {
        const groups = running.consumers?.map((consumer) => consumer.group);
        expect(groups).toContain('notification.payout');
        expect(groups).not.toContain('notification.payment');
      } finally {
        await running.stop?.();
      }
    } finally {
      await previous.stop();
    }
  }, 300_000);

  it('delivers each sample payment event once into the matching buyer inbox through the registered consumer', async () => {
    const buyer = person('buyer');
    const { inbox: centre, running } = await startedModule(buyer);
    const worker = running.consumers?.find((c) => c.group === 'notification.payment');
    if (!worker) throw Error('missing payment consumer');
    expect(worker.topic).toBe('kalakar.money.payment.v1');
    expect(worker.eventTypes).toEqual(['InvoiceIssued', 'PaymentFailed', 'RefundCompleted']);
    const order = toDisplayId('order', newId('order'));
    const invoice = newId('pay');
    const stamp = rfc3339(at('2026-12-10T20:30:00Z'));
    const payment = { aggregateId: toDisplayId('pay', newId('pay')), context: context() };
    const examples = [
      [
        'payment.failed',
        PaymentFailed.create({
          ...payment,
          payload: { order_ref: order, failure_class: 'user_declined', failed_at: stamp },
        }),
      ],
      [
        'invoice.issued',
        InvoiceIssued.create({
          aggregateId: toDisplayId('pay', invoice),
          context: context(),
          payload: {
            invoice_ref: invoice,
            invoice_number: 'TEST/1',
            financial_year: '26-27',
            order_ref: order,
            buyer_kind: 'consumer',
            currency_code: 'INR',
            rate_bp: 0,
            issued_at: stamp,
            series: 'B2C',
            gross_minor: '100',
            tax_minor: '0',
            net_minor: '100',
          },
        }),
      ],
      [
        'refund.completed',
        RefundCompleted.create({
          ...payment,
          payload: {
            order_ref: order,
            refund_ref: newUuidV7(),
            currency_code: 'INR',
            refunded_minor: '100',
            reason_code: 'TEST.SAMPLE',
            credit_note_ref: newUuidV7(),
            completed_at: stamp,
          },
        }),
      ],
    ] as const;
    for (const [key, draft] of examples) {
      for (const channel of ['in_app', 'email'] as const)
        await approveTemplate(
          key,
          'order_updates',
          channel,
          'en_IN',
          'Sample ' + key + ' {{order}} on {{event_date}}',
          ['order', 'event_date'],
        );
      const event = delivered(draft);
      expect(await worker.handle(event)).toBe('handled');
      expect(await worker.handle(event)).toBe('duplicate');
    }
    expect((await centre.inbox(callerOf(buyer))).items.map((i) => i.text).sort()).toEqual(
      examples.map(([key]) => 'Sample ' + key + ' ' + order + ' on 2026-12-11').sort(),
    );
    expect((await centre.inbox(callerOf(person('buyer')))).items).toEqual([]);

    // R-0009: even with sample email wording and a provider, this worker
    // has no authority to read a contact. Check this without the test reader.
    const messages = await forPerson(buyer);
    expect(messages).toHaveLength(3);
    // During quiet hours an untouched queue also has no attempts.
    // Advance only the test dispatcher to the last release in this batch.
    const ready = new Date(
      Math.max(...messages.map((m) => (m.hold?.release_at ?? m.created_at).getTime())),
    );
    const before = sent.length;
    await dispatch({ mongo: appMongo(), providers, now: () => ready });
    expect(sent).toHaveLength(before);
    const started = await forPerson(buyer);
    expect(started).toHaveLength(3);
    for (const message of started) {
      expect(message).toMatchObject({ state: 'dispatching', chain: ['email'] });
      expect(await attemptsOf(message)).toEqual([]);
    }
  });

  async function sendDeskMessages(staff: Person, minutes: number[]) {
    const owner = toDisplayId('user', staff.subject.ref as never);
    const batches: string[] = [];
    for (const minute of minutes) {
      const batch = toDisplayId('batch', newId('batch'));
      batches.push(batch);
      await batchEvents(
        deps(new Date(at('2026-12-15T06:00:00.000Z').getTime() + minute * MINUTE)),
      ).handle(
        delivered(
          DiscrepancyRaised.create({
            aggregateId: batch,
            payload: {
              batch_ref: batch,
              discrepancy_ref: newUuidV7(),
              kind: 'damaged',
              line_ref: null,
              piece_ref: null,
              reason_code: 'DISC.SAMPLE',
              owner,
              sla_due_at: '2026-12-16T04:40:00.000Z',
            },
            context: context(),
          }),
        ),
      );
    }
    return batches;
  }

  it('pages through messages sharing a millisecond exactly once, only for their recipient', async () => {
    const staff = person('staff');
    const other = person('staff');
    const batches = await sendDeskMessages(staff, [0, 1, 1, 1, 1, 2]);
    await sendDeskMessages(other, [1, 1]);
    const { inbox: centre } = await startedModule();
    const me = callerOf(staff);
    const all = await centre.inbox(me);
    expect(all.items).toHaveLength(batches.length);
    const ids = all.items.map((item) => item.notification);
    const ties = ids.slice(1, 5);
    expect(ties).toEqual([...ties].sort().reverse());
    const messages: string[] = [];
    let before: string | undefined;
    for (let n = 0; n < 3; n++) {
      const page = await centre.inbox(me, { limit: 2, ...(before ? { before } : {}) });
      expect(page.unread).toBe(batches.length);
      expect(page.items).toHaveLength(2);
      messages.push(...page.items.map((item) => item.notification));
      before = page.next ?? undefined;
    }
    expect(before).toBeUndefined();
    expect(messages).toEqual(ids);
    expect(new Set(messages).size).toBe(batches.length);
    await expect(centre.inbox(callerOf(other), { before: ties[0] ?? '' })).rejects.toMatchObject({
      code: 'NOTIFY.UNKNOWN',
    });
  });

  it('shows a person their own messages, newest first, in the words they were queued under', async () => {
    const staff = person('staff');
    const batches = await sendDeskMessages(staff, [0, 1, 2]);
    const { inbox: centre } = await startedModule();
    const me = callerOf(staff);
    const first = await centre.inbox(me, { limit: 2 });
    expect(first.unread).toBe(3);
    expect(first.items.map((i) => i.text)).toEqual([
      `Sample: ${batches[2] ?? ''} has a discrepancy, DISC.SAMPLE`,
      `Sample: ${batches[1] ?? ''} has a discrepancy, DISC.SAMPLE`,
    ]);
    expect(first.items[0]).toMatchObject({
      category: 'desk',
      locale: 'en_IN',
      readAt: null,
      isSynthetic: true,
    });
    expect(first.next).toBe(first.items[1]?.notification);
    const rest = await centre.inbox(me, {
      limit: 2,
      ...(first.next === null ? {} : { before: first.next }),
    });
    expect(rest.items.map((i) => i.text)).toEqual([
      `Sample: ${batches[0] ?? ''} has a discrepancy, DISC.SAMPLE`,
    ]);
    expect(rest.next).toBeNull();
    // A page that ends exactly at the last message offers nothing more.
    expect((await centre.inbox(me, { limit: 3 })).next).toBeNull();

    const newest = first.items[0]?.notification ?? '';
    await centre.markRead(me, newest);
    await centre.markRead(me, newest);
    const after = await centre.inbox(me);
    expect(after.unread).toBe(2);
    expect(after.items[0]?.readAt).toBeInstanceOf(Date);

    // Someone else's message, and someone unknown, are not there to be read.
    await expect(centre.markRead(callerOf(person('staff')), newest)).rejects.toMatchObject({
      code: 'NOTIFY.UNKNOWN',
    });
    expect(await centre.inbox(callerOf(person('staff')))).toEqual({
      items: [],
      unread: 0,
      next: null,
    });
  });

  it('asks SVC-01 whose session it is first', async () => {
    const staff = person('staff');
    const { inbox: centre } = await startedModule();
    const me = callerOf(staff);
    denied = me.actor;
    try {
      await expect(centre.inbox(me)).rejects.toMatchObject({ code: 'NOTIFY.NOT_PERMITTED' });
    } finally {
      denied = '';
    }
  });

  it('is empty, and refuses to mark, when this deployment has no notification store', async () => {
    const contracts = new ContractRegistry();
    const running = await NOTIFICATION.start({
      env: { KALAKAR_ENV: 'development' },
      contracts,
      provide: (token, implementation) => {
        contracts.bind(token, implementation);
      },
    });
    expect(running.health?.[0]?.off).toBe(true);
    const centre = contracts.resolve(NOTIFICATION_INBOX);
    expect(await centre.inbox(callerOf(person('staff')))).toEqual({
      items: [],
      unread: 0,
      next: null,
    });
    await expect(centre.markRead(callerOf(person('staff')), 'x')).rejects.toMatchObject({
      code: 'NOTIFY.NOT_CONFIGURED',
    });
    await expect(
      NOTIFICATION.start({ env: {}, contracts: new ContractRegistry(), provide: () => undefined }),
    ).rejects.toMatchObject({ code: 'NOTIFY.NOT_CONFIGURED' });
  });
});

describe("DM-16's own invariants hold on everything this file made (DM-16 §12)", () => {
  it('finds no document any notification invariant names', async () => {
    const stored = await db()
      .collection<{ _id: string; collection: string; pipeline_json: string }>('invariant')
      .find({})
      .toArray();
    expect(stored.map((i) => i._id).sort()).toEqual([
      'inv_attempt_belongs_to_chain',
      'inv_attempt_cites_live_template',
      'inv_delivered_has_delivered_attempt',
      'inv_draft_rule',
      'inv_escalated_was_not_delivered',
      'inv_merged_head_agrees',
      'inv_notification_in_app_template',
      'inv_notification_pins_its_category',
      'inv_opt_outs_are_refusable',
      'inv_pending_still_consented',
      'inv_review_matches_draft',
      'inv_rule_versions_in_order',
      'inv_template_versions_in_order',
    ]);
    const named: Record<string, unknown[]> = {};
    for (const invariant of stored) {
      const pipeline = JSON.parse(invariant.pipeline_json) as Record<string, unknown>[];
      const found = await db().collection(invariant.collection).aggregate(pipeline).toArray();
      if (found.length > 0) named[invariant._id] = found;
    }
    expect(named).toEqual({});
    expect(await db().collection('notification').countDocuments()).toBeGreaterThan(20);
  });
});
