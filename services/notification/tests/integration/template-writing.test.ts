import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  TEMPLATE_WRITING,
  type StaffContract,
  type OwnApprovalRequest,
  type TemplateProposal,
  type TemplateTicket,
  type ConsoleSession,
} from '@kalakar/contracts';
import { newUuidV7 } from '@kalakar/ids';
import { createMongo, MongoServerError, type ServiceMongo } from '@kalakar/mongo';
import type { AccessContract, Authority, Caller } from '@kalakar/permissions';
import { mint, startMongo, type TestMongo } from '@kalakar/testing';
import { collections, type RuleVersionDocument } from '../../src/application/store.js';
import { templateWriting } from '../../src/application/template-writing.js';
import { NOTIFICATION } from '../../src/index.js';

// Only synthetic principals on a disposable replica. The separate Identity
// integration suite exercises the real step-up and single-use SQL transaction.
const person = (): Caller => ({
  actor: mint('user').displayId,
  sessionId: newUuidV7(),
  correlationId: mint('req').displayId,
  onBehalfOf: null,
});
const writer = person(),
  reader = person(),
  other = person();
const permission = 'notification.template.approve';
const denied = { code: 'NOTIFY.TEMPLATE_DENIED' },
  stale = { code: 'NOTIFY.TEMPLATE_STALE' },
  words = { code: 'NOTIFY.TEMPLATE_WORDS' };
const instant = new Date('2098-02-01T08:00:00Z');
const at = (delta: number) => new Date(instant.getTime() + delta);
const scope = { locale: 'hi_IN', channel: 'in_app' } as const;
const proposal: TemplateProposal = {
  ...scope,
  key: 'payout.scheduled',
  version: 1,
  ruleVersion: 1,
  body: 'नमूना {{piece}}',
};
let server: TestMongo | undefined;
let store: ServiceMongo;
let root: ServiceMongo;
const connections: ServiceMongo[] = [];
const rule = (version: number): RuleVersionDocument => ({
  _id: newUuidV7(),
  rule_set: 'notification.delivery',
  version,
  effective_from: at(version),
  approved_at: at(version),
  requested_by: writer.actor,
  approved_by: reader.actor,
  is_synthetic: true,
  categories: ['order_updates', 'payouts', 'account_security'].map((name) => ({
    name,
    purpose: 'transactional',
    is_urgent: false,
    allows_opt_out: false,
    chains: { buyer: ['email'], artisan: name === 'payouts' ? ['email'] : ['whatsapp', 'sms'] },
  })),
});
beforeAll(async () => {
  server = await startMongo(['DM-16']);
  store = createMongo({
    uri: server.appUri('DM-16', 'kalakar_notification'),
    database: 'kalakar_notification',
  });
  connections.push(store);
  root = createMongo({ uri: server.rootUri, database: 'kalakar_notification' });
  connections.push(root);
}, 300000);
afterAll(async () => {
  for (const service of connections) await service.close();
  await server?.stop();
}, 120000);
const views = () =>
  store.db.collection<{ _id: string; request_id: string; previewed_at: Date }>('template_review');
const versions = () => collections(store.db).template;
const audits = () => store.db.collection('outbox');
let time = 100;
function fixture(
  options: {
    production?: boolean;
    sample?: boolean;
    held?: boolean;
    fakeActor?: boolean;
    rollback?: boolean;
    beforeCommit?: () => Promise<void>;
    alter?: (proof: Authority) => Authority;
  } = {},
) {
  let current = at((time += 1000));
  let decisionAt = current;
  let approvedBy = reader.actor;
  const records: OwnApprovalRequest[] = [];
  const uses: unknown[] = [];
  const staff: Pick<
    StaffContract,
    'consoleSession' | 'requestApproval' | 'ownApprovals' | 'pendingApprovals' | 'decideApproval'
  > = {
    consoleSession: (caller) =>
      Promise.resolve<ConsoleSession>({
        userRef: options.fakeActor ? other.actor : caller.actor,
        isSynthetic: options.sample ?? true,
        elevatedUntil: null,
        sessionExpiresAt: at(1e8),
        permissions: options.held === false ? [] : [permission],
        mayApprove: true,
      }),
    requestApproval: (caller, input) => {
      const row: OwnApprovalRequest = {
        ...input,
        requestedBy: caller.actor,
        requestedAt: current,
        requestId: newUuidV7(),
        expiresAt: new Date(current.getTime() + 500),
        state: 'pending',
      };
      records.push(row);
      return Promise.resolve({ requestId: row.requestId, expiresAt: row.expiresAt });
    },
    pendingApprovals: (caller) =>
      Promise.resolve(
        records.filter((r) => r.requestedBy !== caller.actor && r.state === 'pending'),
      ),
    ownApprovals: (caller) =>
      Promise.resolve(records.filter((r) => r.requestedBy === caller.actor)),
    decideApproval: (caller, input) => {
      const row = records.find((r) => r.requestId === input.requestId);
      if (
        !row ||
        row.requestedBy === caller.actor ||
        input.reviewedTemplate !== row.subjectRef ||
        input.decision !== 'approved'
      )
        throw Error('wrong decision');
      approvedBy = caller.actor;
      decisionAt = current;
      records[records.indexOf(row)] = { ...row, state: 'approved' };
      return Promise.resolve();
    },
  };
  const access: AccessContract = {
    evaluate: (req) => {
      uses.push(req);
      const proof = req.dualControl;
      if (!proof || proof === 'own_row') throw Error('approval missing');
      const row = records.find(
        (r) =>
          r.requestId === proof.requestId &&
          r.subjectRef === proof.subjectRef &&
          r.requestedBy === req.caller.actor &&
          r.permission === req.permission,
      );
      if (row?.state !== 'approved') throw Error('not approved');
      records[records.indexOf(row)] = { ...row, state: 'used' };
      const authority: Authority = {
        context: {
          actor: req.caller.actor,
          correlationId: req.caller.correlationId,
          isSynthetic: true,
        },
        permissionUsed: permission,
        granted: { via: 'direct_grant' },
        session: { sessionId: req.caller.sessionId, ipToken: null, userAgentToken: null },
        elevation: {
          kind: 'dual_control',
          elevationId: row.requestId,
          approvedBy,
          approvedAt: decisionAt,
        },
      };
      return Promise.resolve({
        kind: 'permit',
        authority: options.alter?.(authority) ?? authority,
      });
    },
  };
  const mongo: ServiceMongo =
    options.rollback || options.beforeCommit
      ? {
          ...store,
          transaction: (work) =>
            store.transaction(async (session) => {
              const result = await work(session);
              await options.beforeCommit?.();
              if (options.rollback) throw Error('Synthetic interruption');
              return result;
            }),
        }
      : store;
  const api = templateWriting({
    mongo,
    staff: () => staff,
    access: () => access,
    production: options.production ?? false,
    now: () => current,
  });
  async function ask(input: TemplateProposal = proposal) {
    const { requestId } = await api.request(writer, input);
    const row = records.find((v) => v.requestId === requestId);
    if (!row) throw Error('missing proposal');
    return { requestId, subjectRef: row.subjectRef };
  }
  function advance(ms = 1) {
    current = new Date(current.getTime() + ms);
  }
  async function approve(ticket: TemplateTicket) {
    advance();
    const view = await api.preview(reader, ticket);
    advance();
    await api.approve(reader, { ...ticket, renderedSha256: view.renderedSha256 });
    advance();
    return view;
  }
  return { api, ask, approve, advance, uses, records };
}
describe('template writing on DM-16 1.3', () => {
  it('keeps the service off without a database and refuses a missing upgrade', async () => {
    const contracts = new ContractRegistry();
    const mod = await NOTIFICATION.start({
      contracts,
      provide: (token, impl) => {
        contracts.bind(token, impl);
      },
      env: { KALAKAR_ENV: 'development' },
    });
    await expect(contracts.resolve(TEMPLATE_WRITING).options(writer, scope)).rejects.toMatchObject({
      code: 'NOTIFY.NOT_CONFIGURED',
    });
    await mod.stop?.();
    const inv = root.db.collection<{ _id: string; collection: string }>('invariant');
    const filter = { _id: 'inv_review_matches_draft' };
    await inv.updateOne(filter, { $set: { collection: 'template_draft' } });
    try {
      await expect(fixture().ask()).rejects.toMatchObject({ code: 'NOTIFY.TEMPLATE_UNAVAILABLE' });
    } finally {
      await inv.updateOne(filter, { $set: { collection: 'template_review' } });
    }
  });
  it('requires an effective rule and a live, unscoped sample session before any request', async () => {
    const h = fixture();
    expect(await h.api.options(writer, scope)).toEqual([]);
    await expect(h.ask()).rejects.toMatchObject(stale);
    const policies = collections(store.db).rule;
    const policy = rule(1);
    await policies.insertOne({ ...policy, effective_from: at(1e8), approved_at: at(1e8) });
    expect(await h.api.options(writer, scope)).toEqual([]);
    const admin = collections(root.db).rule;
    await admin.updateOne(
      { _id: policy._id },
      { $set: { effective_from: at(1), approved_at: at(1), is_synthetic: false } },
    );
    expect(await h.api.options(writer, scope)).toEqual([]);
    await admin.updateOne({ _id: policy._id }, { $set: { is_synthetic: true } });
    expect(await h.api.options(writer, scope)).toHaveLength(11);
    expect(await h.api.options(writer, { ...scope, channel: 'sms' })).toEqual([]);
    for (const bad of [
      { production: true },
      { sample: false },
      { held: false },
      { fakeActor: true },
    ]) {
      const blocked = fixture(bad);
      await expect(blocked.api.options(writer, scope)).rejects.toMatchObject(denied);
      await expect(blocked.ask()).rejects.toMatchObject(denied);
      expect(blocked.records).toHaveLength(0);
    }
    await expect(
      h.api.request({ ...writer, onBehalfOf: other.actor }, proposal),
    ).rejects.toMatchObject(denied);
    await expect(h.ask({ ...proposal, body: '{{unknown}}' })).rejects.toMatchObject(words);
    await expect(h.ask({ ...proposal, key: 'new.event' })).rejects.toMatchObject(stale);
    await expect(h.ask({ ...proposal, channel: 'email' })).rejects.toMatchObject(stale);
    expect(h.records).toEqual([]);
  });
  it('keeps Identity free of text, recovers a lost request and requires the actual second reader', async () => {
    const h = fixture(),
      t = await h.ask();
    expect(await h.ask()).toEqual(t);
    expect(h.records).toHaveLength(1);
    expect(JSON.stringify(h.records)).not.toContain('नमूना');
    const view = await h.api.preview(writer, t);
    expect(view).toMatchObject({
      ...proposal,
      rendered: 'नमूना ⟦piece⟧',
      parameters: ['piece'],
      author: writer.actor,
    });
    const receipt = { ...t, renderedSha256: view.renderedSha256 };
    expect(await views().countDocuments()).toBe(0);
    await expect(h.api.approve(writer, receipt)).rejects.toMatchObject(denied);
    await expect(h.api.approve(reader, receipt)).rejects.toMatchObject(stale);
    await expect(
      h.api.preview(reader, { ...t, subjectRef: 'notification.template/' + '0'.repeat(64) }),
    ).rejects.toMatchObject(denied);
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(denied);
    await h.api.preview(reader, t);
    const first = await views().findOne({ request_id: t.requestId });
    h.advance();
    expect(await h.api.preview(reader, t)).toEqual(view);
    expect(await views().countDocuments({ request_id: t.requestId })).toBe(1);
    expect(await views().findOne({ request_id: t.requestId })).toEqual(first);
    await expect(h.api.approve(other, receipt)).rejects.toMatchObject(stale);
    await expect(
      h.api.approve(reader, { ...t, renderedSha256: 'f'.repeat(64) }),
    ).rejects.toMatchObject(stale);
    await h.api.approve(reader, receipt);
    await expect(h.api.preview(other, t)).rejects.toMatchObject(denied);
    await expect(h.api.activate(reader, t)).rejects.toMatchObject(denied);
    expect(h.uses).toHaveLength(0);
    h.advance();
    await h.api.activate(writer, t);
    await h.api.activate(writer, t);
    expect(h.uses).toHaveLength(1);
    expect(await versions().findOne({ _id: t.requestId })).toMatchObject({
      template_key: proposal.key,
      body: proposal.body,
      is_synthetic: true,
      approved_by: reader.actor,
      authored_by: writer.actor,
      preview: {
        previewed_at: first?.previewed_at,
        previewed_by: reader.actor,
        rendered_sha256: view.renderedSha256,
      },
    });
    const rows = await audits().find().toArray();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      event_type: 'AuditRecorded',
      envelope: {
        actor: writer.actor,
        payload: {
          entity_type: 'template_version',
          entity_id: t.requestId,
          action: 'activated',
          approved_by: reader.actor,
          permission_used: permission,
          elevation_id: t.requestId,
          after: { subject_id: t.subjectRef },
        },
      },
    });
    expect(JSON.stringify(rows)).not.toContain('नमूना');
    expect(await collections(store.db).notification.countDocuments()).toBe(0);
  });
  it('pins language and fields across channels, and withdraws without erasing the original', async () => {
    const h = fixture();
    expect(await h.api.options(writer, { channel: 'email', locale: 'en_IN' })).toEqual([]);
    expect(await h.api.options(writer, { ...scope, channel: 'sms' })).toEqual([]);
    expect(await h.api.options(writer, { ...scope, channel: 'email' })).toEqual([
      {
        key: proposal.key,
        ruleVersion: 1,
        version: 1,
        category: 'payouts',
        parameters: ['piece'],
        previous: null,
      },
    ]);
    const email = { ...proposal, channel: 'email', body: 'Sample\nनमूना {{piece}}' } as const;
    await expect(h.ask({ ...email, body: 'Sample\n{{amount_minor}}' })).rejects.toMatchObject(
      words,
    );
    const t = await h.ask(email);
    const view = await h.approve(t);
    expect(view).toMatchObject({ emailSubject: 'Sample', rendered: 'नमूना ⟦piece⟧' });
    await h.api.activate(writer, t);
    for (const body of [null, 'Drop the field']) {
      await expect(h.ask({ ...proposal, version: 2, body })).rejects.toMatchObject({
        code: 'NOTIFY.TEMPLATE_DEPENDENCY',
      });
    }
    for (const base of [email, proposal]) {
      const x = fixture();
      const key = await x.ask({ ...base, body: null, version: 2 });
      const reading = await x.approve(key);
      expect(reading.rendered).toBe('Withdraw payout.scheduled ' + base.channel + ' hi_IN v1');
      await x.api.activate(writer, key);
      const row = await versions().findOne({ _id: key.requestId });
      expect(row).toMatchObject({ version: 2, is_withdrawn: true });
      for (const field of ['body', 'params', 'preview']) expect(row).not.toHaveProperty(field);
      expect(await versions().findOne({ channel: base.channel, version: 1 })).toMatchObject({
        body: base.body,
      });
    }
  });
  const next = { ...proposal, key: 'payout.released' };
  it('blocks expiry immediately even before a TTL sweep removes the pair', async () => {
    const h = fixture(),
      t = await h.ask(next);
    await h.approve(t);
    h.advance(497);
    await expect(h.api.preview(writer, t)).rejects.toMatchObject(stale);
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(stale);
    expect(h.uses).toEqual([]);
    expect(await views().countDocuments({ request_id: t.requestId })).toBe(1);
  });
  it('blocks changed words and mismatched review evidence at publication', async () => {
    const h = fixture(),
      t = await h.ask(next);
    await h.approve(t);
    const drafts = root.db.collection<{ _id: string; body: string }>('template_draft');
    const query = { _id: t.requestId };
    await drafts.updateOne(query, { $set: { body: 'altered {{piece}}' } });
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(stale);
    expect(h.uses).toHaveLength(0);
    await drafts.updateOne(query, { $set: { body: 'नमूना {{piece}}' } });
    await root.db
      .collection('template_review')
      .updateOne({ request_id: t.requestId }, { $set: { rendered_sha256: 'a'.repeat(64) } });
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(stale);
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(denied);
    expect(await versions().countDocuments(query)).toBe(0);
  });
  it('accepts no substitute reader, future signature or decision predating a preview', async () => {
    for (const over of [
      { approvedBy: other.actor },
      { approvedAt: instant },
      // Before expiry, one millisecond ahead of the publication attempt.
      'future' as const,
      { approvedAt: at(1e8) },
      { elevationId: newUuidV7() },
    ]) {
      const h = fixture({
        alter: (a) => ({
          ...a,
          elevation: {
            ...a.elevation,
            ...(over === 'future' ? { approvedAt: at(time + 4) } : over),
          },
        }),
      });
      const t = await h.ask(next);
      await h.approve(t);
      await expect(h.api.activate(writer, t)).rejects.toThrow();
      expect(await versions().countDocuments({ _id: t.requestId })).toBe(0);
    }
  });
  it('rolls back audit and publication together if the transaction is interrupted', async () => {
    const count = await audits().countDocuments();
    const h = fixture({ rollback: true }),
      t = await h.ask(next);
    await h.approve(t);
    await expect(h.api.activate(writer, t)).rejects.toThrow('Synthetic interruption');
    expect(await audits().countDocuments()).toBe(count);
    expect(await versions().countDocuments({ _id: t.requestId })).toBe(0);
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(denied);
  });
  it('does not mistake an unrelated duplicate for a completed publication', async () => {
    const h = fixture({
      beforeCommit: () =>
        Promise.reject(new MongoServerError({ code: 11000, message: 'Synthetic collision' })),
    });
    const t = await h.ask(next);
    await h.approve(t);
    await expect(h.api.activate(writer, t)).rejects.toMatchObject(stale);
    expect(await versions().countDocuments({ _id: t.requestId })).toBe(0);
  });
  it('serialises different channels before spending an approval on the sample host', async () => {
    let during: (() => Promise<void>) | undefined;
    const h = fixture({
      beforeCommit: async () => {
        await during?.();
      },
    });
    const base = { ...proposal, locale: 'en_IN' } as const;
    const original = await h.ask(base);
    await h.approve(original);
    await h.api.activate(writer, original);
    const removal = await h.ask({ ...base, body: null, version: 2 });
    const email = await h.ask({ ...base, channel: 'email', body: 'Example\n{{piece}}' });
    await h.approve(removal);
    await h.approve(email);
    during = async () => {
      during = undefined;
      await expect(h.api.activate(writer, removal)).rejects.toMatchObject({
        code: 'NOTIFY.TEMPLATE_BUSY',
      });
    };
    await h.api.activate(writer, email);
    expect(during).toBeUndefined();
    await expect(h.api.activate(writer, removal)).rejects.toMatchObject({
      code: 'NOTIFY.TEMPLATE_DEPENDENCY',
    });
    expect(h.uses).toHaveLength(2);
    expect(await versions().countDocuments({ _id: removal.requestId })).toBe(0);
  });
  it('offers the payment channel to buyers only after matching sample inbox wording', async () => {
    const h = fixture();
    const key = 'payment.failed';
    const ticket = await h.ask({ ...proposal, key, body: 'Sample {{order}}' });
    await h.approve(ticket);
    await h.api.activate(writer, ticket);
    const offers = async (channel: 'email' | 'sms') =>
      (await h.api.options(writer, { ...scope, channel })).filter((v) => v.key === key);
    expect(await offers('sms')).toEqual([]);
    expect(await offers('email')).toMatchObject([
      { key, category: 'order_updates', parameters: ['order'] },
    ]);
  });

  it('serialises competing versions and discards a ticket pinned to a stale policy', async () => {
    const a = fixture(),
      b = fixture(),
      c = fixture();
    const x = await a.ask(next),
      y = await b.ask({ ...next, body: 'another {{piece}}' }),
      z = await c.ask({ ...next, locale: 'en_IN' });
    await a.approve(x);
    await b.approve(y);
    await c.approve(z);
    const results = await Promise.allSettled([
      a.api.activate(writer, x),
      b.api.activate(writer, y),
    ]);
    expect(results.filter((v) => v.status === 'fulfilled')).toHaveLength(1);
    expect(await versions().countDocuments({ template_key: next.key, locale: next.locale })).toBe(
      1,
    );
    await collections(store.db).rule.insertOne(rule(2));
    await expect(c.api.activate(writer, z)).rejects.toMatchObject(stale);
    expect(c.uses).toHaveLength(0);
  });
});
