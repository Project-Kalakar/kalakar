import { describe, expect, it } from '@jest/globals';
import {
  ContractRegistry,
  NOTIFICATION_INBOX,
  type BffRequest,
  type InboxPage,
  type NotificationInboxContract,
} from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { domainProblem } from '../../src/problems.js';
import { adminBff } from '../../src/routes.js';

// The in-app centre in the console (task 2.39): each route asks SVC-15 exactly what was sent and
// answers in the wire form. Every person and message is invented.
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
const newer = mint('notif').displayId;
const older = mint('notif').displayId;
const created = new Date('2026-12-15T04:40:00Z');
const read = new Date('2026-12-15T05:00:00Z');
const page: InboxPage = {
  items: [
    {
      notification: newer,
      category: 'desk',
      text: 'Sample: a batch has a discrepancy',
      locale: 'en_IN',
      createdAt: created,
      readAt: read,
      isSynthetic: true,
    },
  ],
  unread: 4,
  next: older,
};

const calls: { method: string; args: unknown[] }[] = [];
const centre: NotificationInboxContract = {
  inbox: (caller, options) => {
    calls.push({ method: 'inbox', args: [caller.actor, options] });
    return Promise.resolve(page);
  },
  markRead: (caller, notification) => {
    calls.push({ method: 'markRead', args: [caller.actor, notification] });
    return Promise.resolve();
  },
};
const contracts = new ContractRegistry();
contracts.bind(NOTIFICATION_INBOX, centre);
const bff = adminBff(contracts);
const ask = async (path: string, body: unknown) => {
  calls.length = 0;
  return bff.handle(signedIn(path, body));
};

describe("the console's in-app centre (task 2.39)", () => {
  it('tells the signed-in person their own messages in the wire form', async () => {
    expect(await ask('/inbox', { limit: 20, before: older })).toEqual({
      status: 200,
      body: {
        items: [{ ...page.items[0], createdAt: created.toISOString(), readAt: read.toISOString() }],
        unread: 4,
        next: older,
      },
    });
    expect(calls).toEqual([
      { method: 'inbox', args: [person.displayId, { limit: 20, before: older }] },
    ]);
    expect(await ask('/inbox', {})).toMatchObject({ status: 200 });
    expect(calls).toEqual([{ method: 'inbox', args: [person.displayId, {}] }]);
  });

  it('marks one read, for the person asking', async () => {
    expect(await ask('/inbox/read', { notification: newer })).toEqual({ status: 204 });
    expect(calls).toEqual([{ method: 'markRead', args: [person.displayId, newer] }]);
  });

  it('refuses what is not a message, or too much at once, before asking', async () => {
    for (const [path, body] of [
      ['/inbox', { limit: 0 }],
      ['/inbox', { limit: 101 }],
      ['/inbox', { before: 'notif_x' }],
      ['/inbox', { other: true }],
      ['/inbox/read', { notification: mint('po').displayId }],
      ['/inbox/read', {}],
    ] as const) {
      expect(await ask(path, body)).toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it("puts the centre's refusals into words", () => {
    for (const [code, status] of [
      ['NOTIFY.UNKNOWN', 404],
      ['NOTIFY.CHANGED', 409],
      ['NOTIFY.NOT_CONFIGURED', 503],
    ] as const) {
      expect(domainProblem(Object.assign(new Error(code), { code }))).toMatchObject({
        status,
        body: { code },
      });
    }
  });
});
