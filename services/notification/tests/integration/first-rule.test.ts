import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ACCESS,
  ContractRegistry,
  FIRST_DELIVERY,
  STAFF,
  type ConsoleSession,
  type RunningModule,
  type StaffContract,
} from '@kalakar/contracts';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import type { AccessContract, AccessRequest, Authority, Caller } from '@kalakar/permissions';
import { startMongo, type TestMongo } from '@kalakar/testing';
import { firstRule } from '../../src/application/first-rule.js';
import { collections } from '../../src/application/store.js';
import { NOTIFICATION } from '../../src/index.js';

// Stand-in Identity, random actors, test database. Never a staff registration or provider call.
const writer = toDisplayId('user', newId('user'));
const reviewer = toDisplayId('user', newId('user'));
const caller: Caller = {
  actor: writer,
  sessionId: newUuidV7(),
  onBehalfOf: null,
  correlationId: toDisplayId('req', newId('req')),
};
const permission = 'notification.rules.approve';
const justification = 'Synthetic review only';
const expiresAt = new Date('2199-06-15T11:00:00Z');
const denied = { code: 'NOTIFY.RULE_DENIED' };
const changed = { code: 'NOTIFY.RULE_CHANGED' };
let container: TestMongo | undefined;
let client: ServiceMongo | undefined;
const modules: RunningModule[] = [];
const db = () => {
  if (!client) throw new Error('No test store');
  return client;
};
beforeAll(async () => {
  container = await startMongo(['DM-16']);
  client = createMongo({
    uri: container.appUri('DM-16', 'kalakar_notification'),
    database: 'kalakar_notification',
  });
}, 300_000);
afterAll(async () => {
  for (const m of modules) await m.stop?.();
  await client?.close();
  await container?.stop();
}, 120_000);

function harness(
  options: {
    production?: boolean;
    sample?: boolean;
    allowed?: boolean;
    abort?: boolean;
    alter?: (authority: Authority) => Authority;
  } = {},
) {
  const permissions: ConsoleSession['permissions'] = options.allowed === false ? [] : [permission];
  const sent: unknown[] = [];
  const checked: AccessRequest[] = [];
  const pending = new Map<string, string>();
  const staff: Pick<StaffContract, 'consoleSession' | 'requestApproval'> = {
    consoleSession: (who) =>
      Promise.resolve({
        userRef: who.actor,
        isSynthetic: options.sample ?? true,
        elevatedUntil: null,
        sessionExpiresAt: expiresAt,
        permissions,
        mayApprove: true,
      }),
    requestApproval: (who, input) => {
      sent.push({ who, input });
      const requestId = newUuidV7();
      pending.set(requestId, input.subjectRef);
      return Promise.resolve({ requestId, expiresAt });
    },
  };
  const access: AccessContract = {
    evaluate: (request) => {
      checked.push(request);
      const ticket = request.dualControl;
      if (
        request.permission !== permission ||
        request.caller.actor !== writer ||
        !ticket ||
        ticket === 'own_row' ||
        pending.get(ticket.requestId) !== ticket.subjectRef
      ) {
        return Promise.resolve({ kind: 'deny' as const, reason: 'ACCESS.NO_APPROVAL' as const });
      }
      pending.delete(ticket.requestId);
      const authority: Authority = {
        context: { actor: writer, correlationId: caller.correlationId, isSynthetic: true },
        permissionUsed: permission,
        elevation: { kind: 'dual_control', elevationId: ticket.requestId, approvedBy: reviewer },
        granted: { via: 'direct_grant' },
        session: { sessionId: caller.sessionId, ipToken: null, userAgentToken: null },
      };
      return Promise.resolve({
        kind: 'permit' as const,
        authority: options.alter?.(authority) ?? authority,
      });
    },
  };
  const mongo: ServiceMongo = options.abort
    ? {
        ...db(),
        transaction: (work) =>
          db().transaction(async (session) => {
            await work(session);
            throw new Error('Synthetic commit interruption');
          }),
      }
    : db();
  const api = firstRule({
    mongo,
    staff: () => staff,
    access: () => access,
    production: options.production ?? false,
  });
  async function ask() {
    const choices = await api.choices(caller);
    const selected = choices.find(
      (c) => c.quietHours !== null && c.categories.some((v) => v.throttleSeconds !== null),
    );
    if (!selected) throw new Error('Missing sample choice');
    const subjectRef = selected.subjectRef;
    const { requestId } = await api.request(caller, { subjectRef, justification });
    return { subjectRef, approvalId: requestId };
  }
  return { api, ask, sent, checked, pending, staff, access };
}

describe('first delivery rule (2.36)', () => {
  it('derives all four exact subjects from the reviewed six categories, without publishing', async () => {
    const { api, ask, sent } = harness();
    const choices = await api.choices(caller);
    expect(choices).toHaveLength(4);
    expect(new Set(choices.map((c) => c.subjectRef)).size).toBe(4);
    expect(choices.map((c) => [c.quietHours, c.categories.at(-1)?.throttleSeconds])).toEqual([
      [null, null],
      [null, 604800],
      [{ start: 1260, end: 480 }, null],
      [{ start: 1260, end: 480 }, 604800],
    ]);
    for (const c of choices) {
      expect(c.isSynthetic).toBe(true);
      expect(
        c.categories.map((row) => [
          row.name,
          row.purpose,
          row.urgent,
          row.allowsOptOut,
          row.chains.buyer,
          row.chains.artisan,
          row.chains.staff,
          row.chains.corporateContact,
        ]),
      ).toEqual([
        [
          'order_updates',
          'transactional',
          false,
          false,
          ['email'],
          ['whatsapp', 'sms'],
          [],
          ['email'],
        ],
        ['piece_sold', 'transactional', false, false, [], ['whatsapp', 'sms'], [], []],
        ['payouts', 'transactional', false, false, [], ['whatsapp', 'sms'], [], []],
        [
          'account_security',
          'transactional',
          true,
          false,
          ['email'],
          ['sms'],
          ['email'],
          ['email'],
        ],
        ['care_and_followup', 'lifecycle', false, true, ['email'], [], [], ['email']],
        ['new_pieces', 'marketing', false, true, ['email'], [], [], []],
      ]);
      expect(c.categories.slice(0, 5).every((row) => row.throttleSeconds === null)).toBe(true);
    }
    const { subjectRef } = await ask();
    expect(sent).toEqual([{ who: caller, input: { permission, subjectRef, justification } }]);
    expect(await collections(db().db).rule.countDocuments()).toBe(0);
  });

  it('blocks account and environment mismatches, delegated requests and altered subjects before Identity spends a ticket', async () => {
    const { api, ask, sent, checked } = harness();
    const input = await ask();
    for (const other of [
      harness({ production: true }),
      harness({ production: true, sample: false }),
      harness({ sample: false }),
      harness({ allowed: false }),
    ]) {
      await expect(other.api.choices(caller)).rejects.toMatchObject(denied);
      await expect(
        other.api.request(caller, { subjectRef: input.subjectRef, justification }),
      ).rejects.toMatchObject(denied);
      await expect(other.api.activate(caller, input)).rejects.toMatchObject(denied);
      expect(other.sent).toEqual([]);
      expect(other.checked).toEqual([]);
    }
    await expect(api.choices({ ...caller, onBehalfOf: reviewer })).rejects.toMatchObject(denied);
    await expect(
      api.request(caller, { subjectRef: 'forged', justification }),
    ).rejects.toMatchObject(changed);
    await expect(api.activate(caller, { ...input, subjectRef: 'forged' })).rejects.toMatchObject(
      changed,
    );
    await expect(api.activate(caller, { ...input, approvalId: 'unknown' })).rejects.toMatchObject(
      denied,
    );
    expect(checked).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it('spends only the exact approval, refuses expired or swapped tickets and mismatched proofs', async () => {
    const { api, ask, checked, pending } = harness();
    const input = await ask();
    const other = (await api.choices(caller)).find((c) => c.subjectRef !== input.subjectRef);
    if (!other) throw new Error('Missing alternate subject');
    const missing = { decision: { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' } };
    await expect(
      api.activate(caller, { ...input, subjectRef: other.subjectRef }),
    ).rejects.toMatchObject(missing);
    pending.clear();
    await expect(api.activate(caller, input)).rejects.toMatchObject(missing);
    expect(checked.at(-1)).toEqual({
      caller,
      permission,
      dualControl: { requestId: input.approvalId, subjectRef: input.subjectRef },
    });
    const altered: ((a: Authority) => Authority)[] = [
      (a) => ({
        ...a,
        elevation: {
          kind: 'step_up',
          elevationId: a.elevation.kind === 'dual_control' ? a.elevation.elevationId : '',
        },
      }),
      (a) => ({
        ...a,
        elevation: { kind: 'dual_control', elevationId: newUuidV7(), approvedBy: reviewer },
      }),
      (a) => ({
        ...a,
        elevation: {
          kind: 'dual_control',
          elevationId: a.elevation.kind === 'dual_control' ? a.elevation.elevationId : '',
          approvedBy: writer,
        },
      }),
      (a) => ({ ...a, context: { ...a.context, actor: toDisplayId('user', newId('user')) } }),
      (a) => ({ ...a, context: { ...a.context, isSynthetic: false } }),
    ];
    for (const alter of altered) {
      const h = harness({ alter });
      await expect(h.api.activate(caller, await h.ask())).rejects.toMatchObject(denied);
    }
    expect(await collections(db().db).rule.countDocuments()).toBe(0);
  });
  it('rolls back the approval record and audit together and never reuses a spent ticket', async () => {
    const { api, ask } = harness({ abort: true });
    const input = await ask();
    await expect(api.activate(caller, input)).rejects.toThrow('Synthetic commit interruption');
    expect(await collections(db().db).rule.countDocuments()).toBe(0);
    expect(await db().db.collection('outbox').countDocuments()).toBe(0);
    await expect(api.activate(caller, input)).rejects.toMatchObject({
      decision: { reason: 'ACCESS.NO_APPROVAL' },
    });
  });

  it('registers as unavailable with the module off', async () => {
    const contracts = new ContractRegistry();
    modules.push(
      await NOTIFICATION.start({
        env: { KALAKAR_ENV: 'development' },
        contracts,
        provide: (token, impl) => {
          contracts.bind(token, impl);
        },
      }),
    );
    const api = contracts.resolve(FIRST_DELIVERY);
    const off = { code: 'NOTIFY.NOT_CONFIGURED' };
    await expect(api.choices(caller)).rejects.toMatchObject(off);
    await expect(
      api.request(caller, { subjectRef: 'sample', justification }),
    ).rejects.toMatchObject(off);
    await expect(
      api.activate(caller, { subjectRef: 'sample', approvalId: newUuidV7() }),
    ).rejects.toMatchObject(off);
  });

  it('installs one version and one audit in a race, then refuses a stale request before spending it', async () => {
    const h = harness();
    const contracts = new ContractRegistry();
    contracts.bind(STAFF, h.staff as StaffContract);
    contracts.bind(ACCESS, h.access);
    modules.push(
      await NOTIFICATION.start({
        env: {
          KALAKAR_ENV: 'development',
          NOTIFICATION_MONGODB_URI: container?.appUri('DM-16', 'kalakar_notification') ?? '',
        },
        contracts,
        provide: (token, impl) => {
          contracts.bind(token, impl);
        },
      }),
    );
    const api = contracts.resolve(FIRST_DELIVERY);
    const { subjectRef } = await h.ask();
    const tickets = await Promise.all(
      [1, 2].map(() => api.request(caller, { subjectRef, justification })),
    );
    const outcomes = await Promise.allSettled(
      tickets.map((t) => api.activate(caller, { approvalId: t.requestId, subjectRef })),
    );
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((o) => o.status === 'rejected')).toMatchObject({ reason: changed });
    const rules = collections(db().db).rule;
    expect(await rules.countDocuments()).toBe(1);
    const row = await rules.findOne({});
    expect(row).toMatchObject({
      requested_by: writer,
      approved_by: reviewer,
      is_synthetic: true,
      version: 1,
      rule_set: 'notification.delivery',
      quiet_hours: { start_minute: 1260, end_minute: 480 },
    });
    expect(row?.approved_at).toEqual(row?.effective_from);
    expect(row?.categories.at(-1)?.throttle_window_seconds).toBe(604800);
    const audit = await db().db.collection('outbox').find().toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      event_type: 'AuditRecorded',
      topic: 'kalakar.platform.audit.v1',
      envelope: {
        actor: writer,
        payload: {
          service_id: 'SVC-15',
          elevation: 'dual_control',
          elevation_id: tickets[outcomes.findIndex((o) => o.status === 'fulfilled')]?.requestId,
          approved_by: reviewer,
          permission_used: permission,
          action: 'activated',
          after: { subject_id: subjectRef },
        },
      },
    });
    expect(await collections(db().db).notification.countDocuments()).toBe(0);
    const reads = h.checked.length;
    expect(await api.choices(caller)).toEqual([]);
    await expect(api.request(caller, { subjectRef, justification })).rejects.toMatchObject(changed);
    await expect(
      api.activate(caller, { subjectRef, approvalId: newUuidV7() }),
    ).rejects.toMatchObject(changed);
    expect(h.checked).toHaveLength(reads);
  });
});
