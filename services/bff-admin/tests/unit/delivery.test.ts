import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  FIRST_DELIVERY,
  TEMPLATE_WRITING,
  NOTIFICATION_REGISTER,
  type BffRequest,
  type NotificationRegisterContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// Synthetic staff session. No recipient or notification provider.
const person = mint('user');
const signedIn = (path: string, body: unknown): BffRequest => ({
  method: 'POST',
  path,
  query: {},
  body,
  correlationId: 'synthetic-correlation',
  caller: { accountKind: 'staff', actor: person.displayId, onBehalfOf: null, sessionId: person.id },
  browser: {
    adminRequest: true,
    fetchSite: 'same-origin',
    host: 'localhost:4318',
    origin: 'http://localhost:4318',
    cookie: undefined,
    ip: null,
    userAgent: null,
  },
});

const calls: unknown[] = [];
const contracts = new ContractRegistry();
const register: NotificationRegisterContract = {
  templates: (caller, input) => {
    calls.push(['templates', caller.actor, input]);
    return Promise.resolve({ items: [], next: null });
  },
  rules: (caller, input) => {
    calls.push(['rules', caller.actor, input]);
    return Promise.resolve({ items: [], next: null });
  },
};
contracts.bind(NOTIFICATION_REGISTER, register);
const base = '/notifications/first/';
const requestId = '01920000-0000-7000-8000-000000000001';
const subjectRef = 'notification.delivery/v1/' + 'a'.repeat(64);
const justification = 'Synthetic approval request';
const expiresAt = new Date('2027-01-01T00:00:00Z');
contracts.bind(FIRST_DELIVERY, {
  choices: (who) => {
    calls.push(['choices', who.actor]);
    return Promise.resolve([]);
  },
  request: (who, input) => {
    calls.push(['request', who.actor, input]);
    return Promise.resolve({ requestId, expiresAt });
  },
  activate: (who, input) => {
    calls.push(['activate', who.actor, input]);
    return Promise.resolve();
  },
});
const bff = adminBff(contracts);
const templates = '/notifications/templates';
const rules = '/notifications/rules';
const filter = { channel: 'sms', locale: 'hi_IN', after: { key: 'sample.name', version: 1 } };
describe('notification register routes', () => {
  it('forwards only the signed-in caller and the validated filter', async () => {
    calls.length = 0;
    for (const request of [signedIn(templates, filter), signedIn(rules, { before: 2 })]) {
      expect(await bff.handle(request)).toEqual({ status: 200, body: { items: [], next: null } });
    }
    expect(calls).toEqual([
      ['templates', person.displayId, filter],
      ['rules', person.displayId, { before: 2 }],
    ]);
  });
  it('refuses a missing session, foreign scope, a forged caller and invalid cursors before reading', async () => {
    calls.length = 0;
    for (const [path, data] of [
      [rules, { before: 0 }],
      [rules, { before: 1.2 }],
      [rules, { actor: person.displayId }],
      [templates, {}],
      [templates, { ...filter, locale: 'fr_FR' }],
      [templates, { ...filter, channel: 'voice' }],
      [templates, { ...filter, after: { key: 'bad', version: 1 } }],
      [templates, { ...filter, after: { key: 'ok.key', version: -1 } }],
      [templates, { ...filter, isSynthetic: true }],
    ] as const)
      expect(await bff.handle(signedIn(path, data))).toMatchObject({ status: 400 });
    for (const request of [signedIn(templates, filter), signedIn(rules, {})]) {
      expect(await bff.handle({ ...request, caller: null })).toMatchObject({
        status: 403,
        body: { code: 'ADMIN.STAFF_REQUIRED' },
      });
    }
    expect(calls).toEqual([]);
  });
  it('passes the exact subject to both commands and accepts no body, actor or version overrides', async () => {
    calls.length = 0;
    const ask = { subjectRef, justification };
    const apply = { approvalId: requestId, subjectRef };
    expect(await bff.handle(signedIn(base + 'options', null))).toEqual({ status: 200, body: [] });
    expect(await bff.handle(signedIn(base + 'request', ask))).toEqual({
      status: 200,
      body: { requestId, expiresAt: expiresAt.toISOString() },
    });
    expect(await bff.handle(signedIn(base + 'activate', apply))).toEqual({ status: 204 });
    expect(calls).toEqual([
      ['choices', person.displayId],
      ['request', person.displayId, ask],
      ['activate', person.displayId, apply],
    ]);
    calls.length = 0;
    for (const [suffix, input] of [
      ['request', { ...ask, justification: 'x' }],
      ['request', { ...ask, subjectRef: 'forged' }],
      ['request', { ...ask, categories: [] }],
      ['activate', { ...apply, approvalId: 'bad' }],
      ['activate', { ...apply, subjectRef: subjectRef + 'a' }],
      ['activate', { ...apply, approvedBy: person.displayId }],
    ] as const)
      expect(await bff.handle(signedIn(base + suffix, input))).toMatchObject({ status: 400 });
    expect(calls).toEqual([]);
  });
  it('distinguishes denied and stale reads', () => {
    for (const [code, status] of [
      ['NOTIFY.RULE_DENIED', 403],
      ['NOTIFY.RULE_CHANGED', 409],
      ['NOTIFY.REGISTER_CURSOR', 409],
      ['NOTIFY.REGISTER_DENIED', 403],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});

const wording = '/notifications/wording/';
const subject = 'notification.template/' + 'd'.repeat(64);
const ticket = { requestId, subjectRef: subject };
const digest = 'e'.repeat(64);
const receipt = { ...ticket, renderedSha256: digest };
const scope = { locale: 'hi_IN', channel: 'in_app' } as const;
const draft = {
  ...scope,
  key: 'payout.scheduled',
  ruleVersion: 1,
  version: 1,
  body: 'नमूना {{piece}}',
};
const preview = {
  ...draft,
  ...receipt,
  isSynthetic: true,
  author: person.displayId,
  category: 'payouts',
  expiresAt: expiresAt.toISOString(),
  parameters: ['piece'],
  rendered: 'नमूना ⟦piece⟧',
  emailSubject: null,
};
contracts.bind(TEMPLATE_WRITING, {
  options: (who, input) => {
    calls.push(['options', who.actor, input]);
    return Promise.resolve([]);
  },
  request: (who, input) => {
    calls.push(['request', who.actor, input]);
    return Promise.resolve({ requestId, expiresAt });
  },
  preview: (who, input) => {
    calls.push(['preview', who.actor, input]);
    return Promise.resolve(preview);
  },
  approve: (who, input) => {
    calls.push(['approve', who.actor, input]);
    return Promise.resolve();
  },
  activate: (who, input) => {
    calls.push(['activate', who.actor, input]);
    return Promise.resolve();
  },
});
describe('template approvals over the staff edge', () => {
  it('carries the exact arguments from the active session to each operation', async () => {
    calls.length = 0;
    for (const [name, input, response] of [
      ['options', scope, []],
      ['request', draft, { requestId, expiresAt: expiresAt.toISOString() }],
      ['preview', ticket, preview],
      ['approve', receipt, null],
      ['activate', ticket, null],
    ] as const) {
      const req = signedIn(wording + name, input);
      expect(await bff.handle({ ...req, caller: null })).toMatchObject({
        status: 403,
        body: { code: 'ADMIN.STAFF_REQUIRED' },
      });
      expect(await bff.handle(req)).toEqual(
        response === null ? { status: 204 } : { status: 200, body: response },
      );
      expect(calls.splice(0)).toEqual([[name, person.displayId, input]]);
    }
  });
  it('rejects proofs from the client, extra recipients and approval bypass fields', async () => {
    calls.length = 0;
    for (const [name, input] of [
      ['request', { ...draft, recipient: 'sample' }],
      ['request', { ...draft, category: 'payouts' }],
      ['request', { ...draft, parameters: ['piece'] }],
      ['request', { ...draft, isSynthetic: false }],
      ['request', { ...draft, version: 0 }],
      ['request', { ...draft, body: 'x'.repeat(4001) }],
      ['request', { ...draft, ruleVersion: 2147483648 }],
      ['options', { ...scope, locale: 'hi' }],
      ['options', { ...scope, channel: 'voice' }],
      ['preview', { ...ticket, actor: 'someone' }],
      ['preview', { ...ticket, subjectRef: 'bad' }],
      ['approve', ticket],
      ['approve', { ...receipt, renderedSha256: digest + '0' }],
      ['activate', { ...ticket, approvedBy: 'someone' }],
      ['activate', { ...ticket, requestId: 'bad' }],
    ] as const)
      expect(await bff.handle(signedIn(wording + name, input))).toMatchObject({ status: 400 });
    expect(
      await bff.handle(
        signedIn('/approvals/decide', {
          requestId,
          decision: 'approved',
          reviewedTemplate: subject,
        }),
      ),
    ).toMatchObject({ status: 400 });
    expect(calls).toEqual([]);
  });
  it('separates denied, stale, unsafe and unavailable requests', () => {
    for (const [name, status] of [
      ['DENIED', 403],
      ['STALE', 409],
      ['DEPENDENCY', 409],
      ['BUSY', 409],
      ['WORDS', 400],
      ['UNAVAILABLE', 503],
    ] as const) {
      const code = 'NOTIFY.TEMPLATE_' + name;
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
