import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  NOTIFICATION_REGISTER,
  STAFF,
  type ConsoleSession,
  type RunningModule,
  type StaffContract,
} from '@kalakar/contracts';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import type { Caller } from '@kalakar/permissions';
import { startMongo, type TestMongo } from '@kalakar/testing';
import {
  collections,
  type RuleVersionDocument,
  type TemplateDocument,
} from '../../src/application/store.js';
import { NOTIFICATION } from '../../src/index.js';

// Wholly isolated sample versions and accounts. No live policy or recipient.
const author = toDisplayId('user', newId('user'));
const reviewer = toDisplayId('user', newId('user'));
const caller: Caller = {
  actor: author,
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
const rule = 'notification.rules.approve';
const template = 'notification.template.approve';
const filter = { channel: 'sms', locale: 'hi_IN' } as const;
const key = 'sample.piece';
const when = (i: number) => new Date(Date.UTC(2020, 0, 1, 0, i));
const future = new Date('2199-01-01T00:00:00Z');
const words = (version: number, overrides: Partial<TemplateDocument> = {}): TemplateDocument => ({
  _id: newUuidV7(),
  template_key: key,
  category: 'sample',
  ...filter,
  version,
  effective_from: when(version),
  approved_at: when(version),
  is_withdrawn: false,
  authored_by: author,
  approved_by: reviewer,
  is_synthetic: true,
  body: 'नमूना {{piece}} · {{piece}}',
  params: ['piece'],
  preview: { previewed_by: reviewer, previewed_at: when(0), rendered_sha256: '0'.repeat(64) },
  ...overrides,
});
const policy = (version: number): RuleVersionDocument => ({
  _id: newUuidV7(),
  rule_set: 'notification.delivery',
  version,
  effective_from: when(version),
  approved_at: when(version),
  requested_by: author,
  approved_by: reviewer,
  is_synthetic: true,
  categories: [
    {
      name: 'sample',
      purpose: 'transactional',
      is_urgent: false,
      allows_opt_out: false,
      chains: { artisan: ['whatsapp', 'sms'] },
    },
  ],
});
let mongo: TestMongo | undefined;
let root: ServiceMongo | undefined;
const modules: RunningModule[] = [];
beforeAll(async () => {
  mongo = await startMongo(['DM-16']);
  root = createMongo({ uri: mongo.rootUri, database: 'kalakar_notification' });
  const c = collections(root.db);
  const withdrawal = words(21, { is_withdrawn: true });
  delete withdrawal.params;
  delete withdrawal.body;
  delete withdrawal.preview;
  await c.template.insertMany([
    ...Array.from({ length: 20 }, (_, i) => words(i + 1)),
    withdrawal,
    words(22, { effective_from: future, approved_at: future }),
    words(1, { template_key: 'sample.second', body: 'Sample {{missing}}', params: [] }),
    words(1, { template_key: 'sample.third', body: 'Sample only', params: [] }),
    words(1, { locale: 'en_IN' }),
    words(1, { channel: 'email' }),
  ]);
  const recent = policy(21);
  recent.quiet_hours = { start_minute: 1260, end_minute: 480 };
  recent.categories.push({
    name: 'other',
    purpose: 'lifecycle',
    is_urgent: false,
    allows_opt_out: true,
    throttle_window_seconds: 60,
    chains: { buyer: ['email'], corporate_contact: ['sms'], staff: ['email', 'sms'] },
  });
  await c.rule.insertMany([
    ...Array.from({ length: 20 }, (_, i) => policy(i + 1)),
    recent,
    { ...policy(22), effective_from: future, approved_at: future },
  ]);
}, 300_000);
afterAll(async () => {
  for (const m of modules) await m.stop?.();
  await root?.close();
  await mongo?.stop();
}, 120_000);

async function open(mode: 'development' | 'production' | 'off' = 'development', sample = true) {
  const contracts = new ContractRegistry();
  const session: ConsoleSession = {
    userRef: author,
    isSynthetic: sample,
    elevatedUntil: null,
    sessionExpiresAt: future,
    permissions: [template, rule],
    mayApprove: true,
  };
  const staff: Pick<StaffContract, 'consoleSession'> = {
    consoleSession: (who) => {
      expect(who).toEqual(caller);
      return Promise.resolve(session);
    },
  };
  contracts.bind(STAFF, staff as StaffContract);
  const running = await NOTIFICATION.start({
    env:
      mode === 'off'
        ? { KALAKAR_ENV: 'development' }
        : {
            KALAKAR_ENV: mode,
            NOTIFICATION_MONGODB_URI: mongo?.appUri('DM-16', 'kalakar_notification') ?? '',
          },
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
  modules.push(running);
  return { api: contracts.resolve(NOTIFICATION_REGISTER), session };
}

describe('the notification registers (2.36)', () => {
  it('checks the specific permission on every read, including page turns', async () => {
    const { api, session } = await open();

    await api.templates(caller, filter);
    await api.rules(caller, {});
    Object.assign(session, { permissions: [rule] });
    await expect(
      api.templates(caller, { ...filter, after: { key, version: 2 } }),
    ).rejects.toMatchObject({ code: 'NOTIFY.REGISTER_DENIED' });
    Object.assign(session, { permissions: [template] });
    await expect(api.rules(caller, { before: 2 })).rejects.toMatchObject({
      code: 'NOTIFY.REGISTER_DENIED',
    });
  });
  it('keeps withdrawals bare, uses the renderer and continues the same key across pages', async () => {
    const { api } = await open();
    const first = await api.templates(caller, filter);
    expect(first.items.map((row) => row.version)).toEqual(
      Array.from({ length: 20 }, (_, i) => 21 - i),
    );
    expect(first.next).toEqual({ key, version: 2 });
    expect(first.items[0]).toEqual({
      key,
      version: 21,
      category: 'sample',
      text: null,
      isSynthetic: true,
      latest: true,
      effectiveFrom: when(21).toISOString(),
    });
    const second = await api.templates(caller, { ...filter, after: { key, version: 2 } });
    expect(second.next).toBeNull();
    expect(second.items.map((row) => [row.key, row.latest, row.text?.sample])).toEqual([
      [key, false, 'नमूना ⟦piece⟧ · ⟦piece⟧'],
      ['sample.second', true, null],
      ['sample.third', true, 'Sample only'],
    ]);
    expect(second.items[0]?.text).toMatchObject({
      parameters: ['piece'],
      body: 'नमूना {{piece}} · {{piece}}',
    });
    expect(
      (await api.templates(caller, { ...filter, after: { key, version: 1 } })).items[0]?.latest,
    ).toBe(true);
    for (const row of first.items.slice(1)) expect(row.latest).toBe(false);
  });
  it('uses the approved instant and preserves local minutes, channel order and optional rules', async () => {
    const { api } = await open();
    const first = await api.rules(caller, {});
    expect(first.items.map((row) => row.version)).toEqual(
      Array.from({ length: 20 }, (_, i) => 21 - i),
    );
    expect(first.next).toBe(2);
    expect(first.items[0]).toEqual({
      version: 21,
      effectiveFrom: when(21).toISOString(),
      isSynthetic: true,
      quietHours: { start: 1260, end: 480 },
      categories: [
        {
          name: 'sample',
          purpose: 'transactional',
          urgent: false,
          allowsOptOut: false,
          throttleSeconds: null,
          chains: { artisan: ['whatsapp', 'sms'], buyer: [], staff: [], corporateContact: [] },
        },
        {
          name: 'other',
          purpose: 'lifecycle',
          urgent: false,
          allowsOptOut: true,
          throttleSeconds: 60,
          chains: {
            artisan: [],
            buyer: ['email'],
            staff: ['email', 'sms'],
            corporateContact: ['sms'],
          },
        },
      ],
    });
    const earlier = await api.rules(caller, { before: 2 });
    expect(earlier.next).toBeNull();
    expect(earlier.items).toHaveLength(1);
    expect(earlier.items[0]).toMatchObject({ version: 1, quietHours: null });
  });
  it('refuses unknown, future and cross-filter anchors', async () => {
    const { api } = await open();
    for (const input of [
      { ...filter, locale: 'en_IN' as const },
      { ...filter, channel: 'email' as const },
      filter,
    ]) {
      await expect(
        api.templates(caller, { ...input, after: { key, version: input === filter ? 22 : 2 } }),
      ).rejects.toMatchObject({ code: 'NOTIFY.REGISTER_CURSOR' });
    }
    await expect(
      api.templates(caller, { ...filter, after: { key: 'sample.missing', version: 1 } }),
    ).rejects.toMatchObject({ code: 'NOTIFY.REGISTER_CURSOR' });
    await expect(api.rules(caller, { before: 22 })).rejects.toMatchObject({
      code: 'NOTIFY.REGISTER_CURSOR',
    });
  });
  it('excludes test versions from real accounts and production, even as cursors', async () => {
    for (const { api } of [await open('development', false), await open('production')]) {
      expect(await api.templates(caller, filter)).toEqual({ items: [], next: null });
      expect(await api.rules(caller, {})).toEqual({ items: [], next: null });
      await expect(
        api.templates(caller, { ...filter, after: { key, version: 1 } }),
      ).rejects.toMatchObject({ code: 'NOTIFY.REGISTER_CURSOR' });
      await expect(api.rules(caller, { before: 1 })).rejects.toMatchObject({
        code: 'NOTIFY.REGISTER_CURSOR',
      });
    }
  });
  it('reports both registers unavailable when the store is off', async () => {
    const { api } = await open('off');
    await expect(api.templates(caller, filter)).rejects.toMatchObject({
      code: 'NOTIFY.NOT_CONFIGURED',
    });
    await expect(api.rules(caller, {})).rejects.toMatchObject({ code: 'NOTIFY.NOT_CONFIGURED' });
  });
});
