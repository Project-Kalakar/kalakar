import { createHash, createHmac, generateKeyPairSync, randomBytes } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from '@jest/globals';
import type { BuyerAuthContract, ClientInfo, TokenPair } from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import { parseEnvelope, type Envelope } from '@kalakar/events';
import type { Caller } from '@kalakar/permissions';
import { Personal, type VaultClient } from '@kalakar/privacy';
import { mint, startPostgres, type TestPostgres } from '@kalakar/testing';
import { createFirstAdmin } from '../../src/application/accounts.js';
import { evaluate } from '../../src/application/evaluate.js';
import type { BuyerDeps } from '../../src/application/buyers.js';
import { buyerAuthContract, staffContract, tokenVerifier } from '../../src/application/contract.js';
import { accessTokens } from '../../src/infrastructure/access-token.js';
import {
  standInCode,
  standInProvider,
  type GoogleClaims,
  type GoogleProvider,
} from '../../src/infrastructure/google.js';
import { userRef } from '../../src/application/ids.js';
import { IDENTITY } from '../../src/index.js';

// Every person, address and Google ID here is invented (plan §B14). The vault is a stand-in.
const DB = 'kalakar_identity';
let server: TestPostgres;
let pool: Pool;
let deps: BuyerDeps;
let buyers: BuyerAuthContract;

const pepper = randomBytes(32);
const stored = new Map<string, string>();
const tokenised: { subject: string; tokenClass: string }[] = [];
/** Each token's subject and value, as given: the vault's own read checks the one, gives the other. */
const owned = new Map<string, { readonly ref: string; readonly value: string }>();
const ownReads: { token: string; purpose: string; actor: string; onBehalfOf: string | null }[] = [];
/** When set, each name tokenised waits until this many have arrived: two sign-ins side by side. */
let nameGate: { readonly want: number; readonly arrived: (() => void)[] } | null = null;
const vault: VaultClient = {
  tokenise({ subject, tokenClass, value }) {
    tokenised.push({ subject: subject.type, tokenClass });
    const key = [subject.type, subject.ref, tokenClass, value.reveal().toLowerCase()].join('|');
    let token = stored.get(key);
    if (token === undefined) {
      token = mint('tok').displayId;
      stored.set(key, token);
      owned.set(token, { ref: subject.ref, value: value.reveal() });
    }
    const answer = { token, bidx: null };
    const gate = nameGate;
    if (gate === null || tokenClass !== 'full_name') return Promise.resolve(answer);
    return new Promise((resolve) => {
      gate.arrived.push(() => {
        resolve(answer);
      });
      if (gate.arrived.length === gate.want) for (const go of gate.arrived) go();
    });
  },
  detokenise: () => Promise.resolve({ kind: 'withheld_erased' }),
  readOwn({ token, purpose, caller }) {
    ownReads.push({ token, purpose, actor: caller.actor, onBehalfOf: caller.onBehalfOf });
    const held = owned.get(token);
    if (held === undefined) {
      return Promise.resolve({ kind: 'not_permitted', reason: 'PRIVACY.UNKNOWN_TOKEN' });
    }
    return Promise.resolve(
      userRef(held.ref) === caller.actor
        ? { kind: 'value', value: Personal.of(held.value) }
        : { kind: 'not_permitted', reason: 'PRIVACY.NOT_SUBJECT' },
    );
  },
  blindIndex(_class, value) {
    const email = value.reveal().trim().toLowerCase();
    if (!email.includes('@')) {
      return Promise.reject(Object.assign(new Error('x'), { code: 'PRIVACY.BAD_VALUE' }));
    }
    return Promise.resolve(createHmac('sha256', pepper).update(email).digest());
  },
  hasConsent: () => Promise.resolve(false),
};

/** Google, played: it vouches for whatever the test says next, or for what a code was given. */
let next: GoogleClaims | null = null;
const byCode = new Map<string, GoogleClaims>();
const challenges: string[] = [];
const played: GoogleProvider = {
  kind: 'google',
  authorizeUrl: ({ state, challenge }) => {
    challenges.push(challenge);
    return `https://accounts.google.com/o/oauth2/v2/auth?state=${state}`;
  },
  exchange: ({ code }) => {
    const claims = byCode.get(code) ?? next;
    return claims === null ? Promise.reject(new Error('no claims')) : Promise.resolve(claims);
  },
};

let clock = new Date('2026-12-16T05:00:00Z');
const pass = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

beforeAll(async () => {
  server = await startPostgres(['DM-02']);
  const { host, port } = server.connection(DB, 'kalakar_identity_app');
  const env = { KLK_PG_HOST: host, KLK_PG_PORT: port.toString(), KLK_PG_TRUST: 'true' };
  await IDENTITY.seed?.({ env, auditActions: [] });
  pool = createPool(server.connection(DB, 'kalakar_identity_app'));
  deps = {
    pool,
    vault,
    secrets: {
      put: (id) => Promise.resolve(`local:totp/${id}`),
      get: () => Promise.resolve(''),
      remove: () => Promise.resolve(),
    },
    leaked: { isLeaked: () => Promise.resolve(false) },
    tokens: accessTokens(generateKeyPairSync('ed25519').privateKey),
    isSynthetic: true,
    costs: { memoryKib: 19_456, iterations: 2, parallelism: 1 },
    now: () => clock,
    google: played,
  };
  buyers = buyerAuthContract(deps);
}, 180_000);

afterAll(async () => {
  await pool.end();
  await server.stop();
});

beforeEach(() => {
  pass(MINUTE);
});

const sql = (text: string, params: readonly unknown[] = []) => server.asSuperuser(DB, text, params);
const client = (): ClientInfo => ({
  ip: Personal.of('203.0.113.9'),
  userAgent: Personal.of('Synthetic Browser/2.0'),
  correlationId: mint('req').displayId,
});
const envelopes = async (eventType: string): Promise<Envelope[]> =>
  (
    await sql(`SELECT envelope FROM app.outbox WHERE event_type = $1 ORDER BY outbox_id`, [
      eventType,
    ])
  ).map((row) => parseEnvelope(row['envelope']));
const codeOf = async (attempt: Promise<unknown>) =>
  (
    (await attempt.then(
      () => ({}),
      (e: unknown) => e,
    )) as { code?: string }
  ).code;

let people = 0;
const claimsFor = (over: Partial<GoogleClaims> = {}): GoogleClaims => {
  people += 1;
  return {
    subject: `1000000000${String(people)}`,
    email: Personal.of(`buyer${String(people)}@example.test`),
    emailVerified: true,
    name: null,
    ...over,
  };
};

/** The whole round trip: leave for Google, come back with its answer. */
async function signIn(claims: GoogleClaims, returnTo = '/'): Promise<TokenPair> {
  const start = await buyers.googleStart(returnTo);
  const state = new URL(start.url).searchParams.get('state') ?? '';
  next = claims;
  const { pair } = await buyers.googleFinish(
    { code: 'code', state, cookie: start.cookie },
    client(),
  );
  return pair;
}
const callerOf = async (pair: TokenPair): Promise<Caller> => {
  const identity = await tokenVerifier(deps).verify(pair.accessToken);
  if (identity?.sessionId === undefined || identity.sessionId === null) throw new Error('refused');
  return {
    actor: identity.actor,
    onBehalfOf: identity.onBehalfOf,
    sessionId: identity.sessionId,
    correlationId: mint('req').displayId,
    userAgentToken: identity.userAgentToken ?? null,
  };
};
const accountOf = async (email: string) =>
  (
    await sql(
      `SELECT u.user_id, u.display_id, u.user_kind, u.status, u.is_synthetic, u.email_token,
              u.full_name_token, u.phone_token
         FROM app.user_account u WHERE u.email_bidx_v1 = $1`,
      [createHmac('sha256', pepper).update(email).digest()],
    )
  )[0];

describe('a buyer signs in with Google (decision 0091)', () => {
  it('is made a buyer the first time: the address a token, the BUYER role, the link, a web session', async () => {
    const claims = claimsFor();
    const before = (await envelopes('UserRegistered')).length;
    const pair = await signIn(claims);
    const account = await accountOf(claims.email.reveal());
    expect(account).toMatchObject({
      user_kind: 'buyer',
      status: 'active',
      is_synthetic: true,
      full_name_token: null,
      phone_token: null,
    });
    expect(String(account?.['email_token'])).toMatch(/^tok_/);
    const userId = String(account?.['user_id']);
    expect(
      await sql(`SELECT provider, subject FROM app.oauth_identity WHERE user_id = $1`, [userId]),
    ).toEqual([{ provider: 'google', subject: claims.subject }]);
    expect(
      await sql(
        `SELECT r.role_name FROM app.role_assignment a JOIN app.role r USING (role_id)
          WHERE a.user_id = $1 AND a.status = 'active'`,
        [userId],
      ),
    ).toEqual([{ role_name: 'BUYER' }]);
    const [session] = await sql(
      `SELECT client_kind, auth_method, started_at, absolute_expiry, ip_token FROM app.session
        WHERE user_id = $1`,
      [userId],
    );
    expect(session).toMatchObject({ client_kind: 'web', auth_method: 'google_oauth' });
    expect(String(session?.['ip_token'])).toMatch(/^tok_/);
    const started = (session?.['started_at'] as Date).getTime();
    expect((session?.['absolute_expiry'] as Date).getTime() - started).toBe(90 * DAY);
    const [token] = await sql(
      `SELECT t.issued_at, t.expires_at FROM app.refresh_token t JOIN app.session s USING (session_id)
        WHERE s.user_id = $1`,
      [userId],
    );
    const issued = (token?.['issued_at'] as Date).getTime();
    expect((token?.['expires_at'] as Date).getTime() - issued).toBe(30 * DAY);
    expect(pair.refreshExpiresAt?.getTime()).toBe(issued + 30 * DAY);
    expect(pair.sessionExpiresAt.getTime()).toBe(started + 90 * DAY);

    const registered = (await envelopes('UserRegistered')).slice(before);
    expect(registered.map((e) => e.payload)).toEqual([
      {
        user_id: userId,
        user_kind: 'buyer',
        email_token: account?.['email_token'],
        phone_token: null,
        full_name_token: null,
      },
    ]);
    const audited = (await envelopes('AuditRecorded'))
      .filter((e) => e.actor === account?.['display_id'])
      .map((e) => `${String(e.payload['entity_type'])}.${String(e.payload['action'])}`);
    expect(audited).toEqual([
      'user_account.registered',
      'role_assignment.granted',
      'oauth_identity.linked',
    ]);
    // Every personal value went to the vault as the buyer's, never as staff's.
    expect(new Set(tokenised.map(({ subject }) => subject))).toEqual(new Set(['buyer']));
    const [login] = await sql(
      `SELECT event_type, outcome, auth_method, is_new_device FROM app.auth_event
        WHERE user_id = $1`,
      [userId],
    );
    expect(login).toEqual({
      event_type: 'login',
      outcome: 'success',
      auth_method: 'google_oauth',
      is_new_device: true,
    });

    const caller = await callerOf(pair);
    expect((await tokenVerifier(deps).verify(pair.accessToken))?.accountKind).toBe('buyer');
    expect(await buyers.session(caller)).toMatchObject({
      userRef: account?.['display_id'],
      isSynthetic: true,
    });
  });

  it('is the same buyer the next time, with no second account', async () => {
    const claims = claimsFor();
    await signIn(claims);
    const registered = (await envelopes('UserRegistered')).length;
    pass(DAY);
    await signIn(claims);
    expect((await envelopes('UserRegistered')).length).toBe(registered);
    const userId = String((await accountOf(claims.email.reveal()))?.['user_id']);
    expect(
      await sql(`SELECT count(*)::int AS n FROM app.session WHERE user_id = $1`, [userId]),
    ).toEqual([{ n: 2 }]);
  });

  it('is found by Google ID first, whatever address Google now gives', async () => {
    const claims = claimsFor();
    await signIn(claims);
    const userId = (await accountOf(claims.email.reveal()))?.['user_id'];
    await signIn({ ...claims, email: Personal.of('renamed@example.test') });
    expect(await accountOf('renamed@example.test')).toBeUndefined();
    const [latest] = await sql(
      `SELECT user_id FROM app.session ORDER BY started_at DESC, ctid DESC LIMIT 1`,
    );
    expect(latest?.['user_id']).toBe(userId);
  });

  it('links a buyer who had an account without Google, by the address Google verified', async () => {
    const claims = claimsFor();
    await signIn(claims);
    const userId = String((await accountOf(claims.email.reveal()))?.['user_id']);
    await sql(`DELETE FROM app.oauth_identity WHERE user_id = $1`, [userId]);
    await signIn({ ...claims, subject: '2000000000001' });
    expect(
      await sql(`SELECT subject FROM app.oauth_identity WHERE user_id = $1`, [userId]),
    ).toEqual([{ subject: '2000000000001' }]);
  });

  it('refuses a second Google account for an address another Google account holds', async () => {
    const claims = claimsFor();
    await signIn(claims);
    expect(await codeOf(signIn({ ...claims, subject: '3000000000001' }))).toBe(
      'AUTH.GOOGLE_ACCOUNT_DIFFERS',
    );
  });

  it('refuses an address Google has not verified, and makes nothing', async () => {
    const claims = claimsFor({ emailVerified: false });
    expect(await codeOf(signIn(claims))).toBe('AUTH.EMAIL_NOT_VERIFIED');
    expect(await accountOf(claims.email.reveal())).toBeUndefined();
  });

  it("refuses a member of staff's address: Google is for buyers only (D-19)", async () => {
    await createFirstAdmin(
      deps,
      {
        email: Personal.of('founder@example.test'),
        fullName: Personal.of('Synthetic Founder'),
        password: Personal.of('synthetic passphrase'),
      },
      mint('req').displayId,
    );
    const sessions = await sql(`SELECT count(*)::int AS n FROM app.session`);
    expect(await codeOf(signIn(claimsFor({ email: Personal.of('Founder@Example.test') })))).toBe(
      'AUTH.NOT_A_BUYER',
    );
    expect(await sql(`SELECT count(*)::int AS n FROM app.session`)).toEqual(sessions);
  });

  it('refuses a suspended buyer', async () => {
    const claims = claimsFor();
    await signIn(claims);
    await sql(
      `UPDATE app.user_account SET status = 'suspended', status_reason_code = 'TEST.SUSPENDED'
        WHERE user_id = $1`,
      [(await accountOf(claims.email.reveal()))?.['user_id']],
    );
    expect(await codeOf(signIn(claims))).toBe('AUTH.REFUSED');
  });

  it('meets itself: two first sign-ins at once make one buyer', async () => {
    const claims = claimsFor();
    const starts = await Promise.all([buyers.googleStart('/'), buyers.googleStart('/')]);
    next = claims;
    await Promise.all(
      starts.map((start) =>
        buyers.googleFinish(
          {
            code: 'code',
            state: new URL(start.url).searchParams.get('state') ?? '',
            cookie: start.cookie,
          },
          client(),
        ),
      ),
    );
    expect(
      await sql(`SELECT count(*)::int AS n FROM app.oauth_identity WHERE subject = $1`, [
        claims.subject,
      ]),
    ).toEqual([{ n: 1 }]);
    const userId = (await accountOf(claims.email.reveal()))?.['user_id'];
    expect(
      await sql(`SELECT count(*)::int AS n FROM app.session WHERE user_id = $1`, [userId]),
    ).toEqual([{ n: 2 }]);
  });
});

describe("the buyer's own name and address (decision 0101)", () => {
  const audits = async (actor: unknown, action: string) =>
    (await envelopes('AuditRecorded')).filter(
      (e) => e.actor === actor && e.payload['action'] === action,
    );

  it("keeps Google's name at the first sign-in and shows the buyer their own name and address", async () => {
    const claims = claimsFor({ name: Personal.of('Asha Rao') });
    const before = (await envelopes('UserRegistered')).length;
    const caller = await callerOf(await signIn(claims));
    const account = await accountOf(claims.email.reveal());
    const nameToken = String(account?.['full_name_token']);
    expect(nameToken).toMatch(/^tok_/);
    expect(nameToken).not.toBe(account?.['email_token']);
    expect(owned.get(nameToken)?.value).toBe('Asha Rao');
    const [registered] = (await envelopes('UserRegistered')).slice(before);
    expect(registered?.payload['full_name_token']).toBe(nameToken);
    const [audit] = await audits(account?.['display_id'], 'registered');
    expect(JSON.stringify(audit?.payload)).toContain(nameToken);

    const reads = ownReads.length;
    const profile = await buyers.profile(caller);
    expect(profile.name?.reveal()).toBe('Asha Rao');
    expect(profile.email?.reveal()).toBe(claims.email.reveal());
    expect(ownReads.slice(reads).sort((a, b) => a.token.localeCompare(b.token))).toEqual(
      [nameToken, String(account?.['email_token'])].sort().map((token) => ({
        token,
        purpose: 'shown to the buyer on their own pages',
        actor: caller.actor,
        onBehalfOf: null,
      })),
    );
  });

  it('takes a name for a buyer who had none, once: a later name does not replace it', async () => {
    const claims = claimsFor();
    const first = await callerOf(await signIn(claims));
    expect((await buyers.profile(first)).name).toBeNull();
    const account = await accountOf(claims.email.reveal());
    expect(account?.['full_name_token']).toBeNull();

    pass(MINUTE);
    const second = await callerOf(await signIn({ ...claims, name: Personal.of('Ravi Kumar') }));
    const named = await accountOf(claims.email.reveal());
    const token = String(named?.['full_name_token']);
    expect(token).toMatch(/^tok_/);
    expect((await buyers.profile(second)).name?.reveal()).toBe('Ravi Kumar');
    const recorded = await audits(account?.['display_id'], 'name_recorded');
    expect(recorded).toHaveLength(1);
    expect(JSON.stringify(recorded[0]?.payload)).toContain(token);

    pass(MINUTE);
    await signIn({ ...claims, name: Personal.of('Someone Else') });
    expect((await accountOf(claims.email.reveal()))?.['full_name_token']).toBe(token);
    expect(await audits(account?.['display_id'], 'name_recorded')).toHaveLength(1);
  });

  it("shows nothing the vault will not give as the buyer's own", async () => {
    const one = claimsFor({ name: Personal.of('Meera Shah') });
    const other = claimsFor({ name: Personal.of('Kiran Das') });
    const caller = await callerOf(await signIn(one));
    await signIn(other);
    // The vault is asked as this buyer; another buyer's token would be refused, not shown.
    const theirs = await accountOf(other.email.reveal());
    const read = await vault.readOwn({
      token: String(theirs?.['full_name_token']),
      purpose: 'shown to the buyer on their own pages',
      caller,
    });
    expect(read).toEqual({ kind: 'not_permitted', reason: 'PRIVACY.NOT_SUBJECT' });
    expect((await buyers.profile(caller)).name?.reveal()).toBe('Meera Shah');
  });

  it('is refused once the buyer has signed out, and to an account that is not a buyer', async () => {
    const caller = await callerOf(await signIn(claimsFor({ name: Personal.of('Leela Nair') })));
    await buyers.signOut(caller);
    expect(await codeOf(buyers.profile(caller))).toBe('AUTH.SESSION_OVER');
  });

  it('answers no profile to a session of an account that is not a buyer (AI43)', async () => {
    const claims = claimsFor({ name: Personal.of('Uma Iyer') });
    const caller = await callerOf(await signIn(claims));
    await sql(`UPDATE app.user_account SET user_kind = 'corporate_contact' WHERE user_id = $1`, [
      (await accountOf(claims.email.reveal()))?.['user_id'],
    ]);
    const reads = ownReads.length;
    expect(await codeOf(buyers.profile(caller))).toBe('AUTH.SESSION_OVER');
    expect(ownReads.length).toBe(reads);
  });

  it('keeps the name in the account as it is made, and records no name after (AI42)', async () => {
    const claims = claimsFor({ name: Personal.of('Neha Gill') });
    await signIn(claims);
    const account = await accountOf(claims.email.reveal());
    expect(String(account?.['full_name_token'])).toMatch(/^tok_/);
    expect(await audits(account?.['display_id'], 'name_recorded')).toEqual([]);
  });

  it('asks the vault for no name for a buyer who has one (AI39)', async () => {
    const claims = claimsFor({ name: Personal.of('Arjun Sen') });
    await signIn(claims);
    pass(MINUTE);
    const before = tokenised.length;
    await signIn({ ...claims, name: Personal.of('Arjun Sen Junior') });
    expect(tokenised.slice(before).filter((t) => t.tokenClass === 'full_name')).toEqual([]);
  });

  it('keeps one name when two sign-ins bring two at once: the first kept stands (AI40)', async () => {
    const claims = claimsFor();
    await signIn(claims);
    const account = await accountOf(claims.email.reveal());
    expect(account?.['full_name_token']).toBeNull();
    pass(MINUTE);
    const one = await buyers.googleStart('/');
    const two = await buyers.googleStart('/');
    byCode.set('first', { ...claims, name: Personal.of('Kavya One') });
    byCode.set('second', { ...claims, name: Personal.of('Kavya Two') });
    nameGate = { want: 2, arrived: [] };
    try {
      await Promise.all(
        [
          ['first', one],
          ['second', two],
        ].map(([code, start]) => {
          const begun = start as Awaited<ReturnType<typeof buyers.googleStart>>;
          return buyers.googleFinish(
            {
              code: code as string,
              state: new URL(begun.url).searchParams.get('state') ?? '',
              cookie: begun.cookie,
            },
            client(),
          );
        }),
      );
    } finally {
      nameGate = null;
      byCode.clear();
    }
    const kept = String((await accountOf(claims.email.reveal()))?.['full_name_token']);
    expect(['Kavya One', 'Kavya Two']).toContain(owned.get(kept)?.value);
    const recorded = await audits(account?.['display_id'], 'name_recorded');
    expect(recorded).toHaveLength(1);
    expect(JSON.stringify(recorded[0]?.payload)).toContain(kept);
  });

  it("gives the session's own sign-in instant with every permit (AI45)", async () => {
    const signedInAt = clock;
    const caller = await callerOf(await signIn(claimsFor()));
    pass(5 * MINUTE);
    const decision = await evaluate(deps, { caller, permission: 'account.self.manage' });
    expect(decision.kind === 'permit' && decision.authority.signedInAt).toEqual(signedInAt);
  });
});

describe("the answer must be to this browser's own request", () => {
  const finish = (state: string, cookie: string) => {
    next = claimsFor();
    return buyers.googleFinish({ code: 'code', state, cookie }, client());
  };

  it('refuses another state, a cookie that is not ours, and an answer after ten minutes', async () => {
    const start = await buyers.googleStart('/');
    const state = new URL(start.url).searchParams.get('state') ?? '';
    expect(await codeOf(finish('x'.repeat(43), start.cookie))).toBe('AUTH.GOOGLE_STATE');
    expect(await codeOf(finish(state, 'not-a-cookie'))).toBe('AUTH.GOOGLE_STATE');
    const kept = JSON.parse(Buffer.from(start.cookie, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
    const bent = Buffer.from(JSON.stringify({ ...kept, verifier: 'short' })).toString('base64url');
    expect(await codeOf(finish(state, bent))).toBe('AUTH.GOOGLE_STATE');
    pass(10 * MINUTE + 1);
    expect(await codeOf(finish(state, start.cookie))).toBe('AUTH.GOOGLE_STATE');
  });

  it('returns to the page it began on, and only to a page of the site', async () => {
    for (const [given, expected] of [
      ['/pieces/a-shawl', '/pieces/a-shawl'],
      ['//evil.example.test/x', '/'],
    ] as const) {
      const start = await buyers.googleStart(given);
      next = claimsFor();
      const { returnTo } = await buyers.googleFinish(
        {
          code: 'code',
          state: new URL(start.url).searchParams.get('state') ?? '',
          cookie: start.cookie,
        },
        client(),
      );
      expect(returnTo).toBe(expected);
    }
  });

  it('keeps the cookie for ten minutes and holds the PKCE challenge of its own verifier', async () => {
    const start = await buyers.googleStart('/');
    expect(start.cookieExpiresAt.getTime() - clock.getTime()).toBe(10 * MINUTE);
    const kept = JSON.parse(Buffer.from(start.cookie, 'base64url').toString('utf8')) as {
      state: string;
      nonce: string;
      verifier: string;
    };
    expect(new URL(start.url).searchParams.get('state')).toBe(kept.state);
    expect(new Set([kept.state, kept.nonce, kept.verifier]).size).toBe(3);
  });
});

describe('staying signed in: 30 days away, 90 at most (decision 0050)', () => {
  it('renews within 30 days, each token once, and lapses after 30 days unused', async () => {
    const first = await signIn(claimsFor());
    pass(29 * DAY);
    const second = await buyers.refresh(first.refreshToken, client());
    expect(second.refreshExpiresAt?.getTime()).toBe(clock.getTime() + 30 * DAY);
    pass(30 * DAY + 1);
    expect(await codeOf(buyers.refresh(second.refreshToken, client()))).toBe('AUTH.SESSION_OVER');
  });

  it('ends at 90 days however often the buyer comes back', async () => {
    let pair = await signIn(claimsFor());
    const end = pair.sessionExpiresAt.getTime();
    for (let day = 0; day < 3; day += 1) {
      pass(29 * DAY);
      pair = await buyers.refresh(pair.refreshToken, client());
    }
    // Day 87: the next token lapses with the session, not 30 days on.
    expect(pair.refreshExpiresAt?.getTime()).toBe(end);
    pass(3 * DAY);
    expect(await codeOf(buyers.refresh(pair.refreshToken, client()))).toBe('AUTH.SESSION_OVER');
  });

  it("never renews across kinds: a buyer's token at a console, nor a console's on the site", async () => {
    const buyer = await signIn(claimsFor());
    const staff = staffContract(deps);
    expect(await codeOf(staff.refresh(buyer.refreshToken, client()))).toBe('AUTH.SESSION_OVER');
    // The refusal spent nothing: the buyer's own door still renews it.
    await buyers.refresh(buyer.refreshToken, client());
  });

  it('signs out, and the session is over', async () => {
    const pair = await signIn(claimsFor());
    const caller = await callerOf(pair);
    await buyers.signOut(caller);
    expect(await codeOf(buyers.session(caller))).toBe('AUTH.SESSION_OVER');
    expect(await codeOf(buyers.refresh(pair.refreshToken, client()))).toBe('AUTH.SESSION_OVER');
  });
});

describe('what fault batch AC found', () => {
  const pendingOf = (cookie: string) =>
    JSON.parse(Buffer.from(cookie, 'base64url').toString('utf8')) as Record<string, unknown>;

  it('returns only to a page of the site, whatever the cookie says (AC04)', async () => {
    const start = await buyers.googleStart('/');
    const bent = Buffer.from(
      JSON.stringify({ ...pendingOf(start.cookie), returnTo: '//evil.example.test/x' }),
    ).toString('base64url');
    next = claimsFor();
    const { returnTo } = await buyers.googleFinish(
      { code: 'code', state: new URL(start.url).searchParams.get('state') ?? '', cookie: bent },
      client(),
    );
    expect(returnTo).toBe('/');
  });

  it("sends Google the S256 challenge of the browser's own verifier (AC07)", async () => {
    const start = await buyers.googleStart('/');
    const verifier = String(pendingOf(start.cookie)['verifier']);
    expect(challenges.at(-1)).toBe(
      createHash('sha256').update(verifier, 'ascii').digest('base64url'),
    );
  });

  it('refuses a Google ID linked to an account that is not a buyer (AC09)', async () => {
    const claims = claimsFor();
    await signIn(claims);
    await sql(`UPDATE app.user_account SET user_kind = 'corporate_contact' WHERE user_id = $1`, [
      (await accountOf(claims.email.reveal()))?.['user_id'],
    ]);
    expect(await codeOf(signIn(claims))).toBe('AUTH.NOT_A_BUYER');
  });

  it("makes the stand-in's accounts test accounts even where others would be real (AC14)", async () => {
    const real = buyerAuthContract({
      ...deps,
      isSynthetic: false,
      google: standInProvider('http://localhost:3100'),
    });
    const start = await real.googleStart('/');
    await real.googleFinish(
      {
        code: real.standInCode({ email: Personal.of('ac14@example.test'), state: '' }),
        state: new URL(start.url).searchParams.get('state') ?? '',
        cookie: start.cookie,
      },
      client(),
    );
    expect((await accountOf('ac14@example.test'))?.['is_synthetic']).toBe(true);
  });

  it("gives no buyer's session to a session of another kind of account (AC21)", async () => {
    const claims = claimsFor();
    const caller = await callerOf(await signIn(claims));
    await sql(`UPDATE app.user_account SET user_kind = 'corporate_contact' WHERE user_id = $1`, [
      (await accountOf(claims.email.reveal()))?.['user_id'],
    ]);
    expect(await codeOf(buyers.session(caller))).toBe('AUTH.SESSION_OVER');
  });

  it("tokenises a renewing buyer's browser as the buyer's (AC25)", async () => {
    const pair = await signIn(claimsFor());
    const before = tokenised.length;
    await buyers.refresh(pair.refreshToken, client());
    expect(tokenised.slice(before).map(({ subject }) => subject)).toEqual(['buyer']);
  });
});

describe('the stand-in, where there is no Google client', () => {
  it('gives a code for an address, only when it is the provider', async () => {
    expect(() => buyers.standInCode({ email: Personal.of('a@example.test'), state: 's' })).toThrow(
      'AUTH.STAND_IN_ONLY',
    );
    const standIn = buyerAuthContract({
      ...deps,
      google: standInProvider('http://localhost:3100'),
    });
    const start = await standIn.googleStart('/');
    const url = new URL(start.url);
    expect(url.origin + url.pathname).toBe('http://localhost:3100/api/buyer/auth/google/stand-in');
    const code = standIn.standInCode({ email: Personal.of('stand.in@example.test'), state: '' });
    expect(code).toBe(standInCode(Personal.of('stand.in@example.test')));
    await standIn.googleFinish(
      { code, state: url.searchParams.get('state') ?? '', cookie: start.cookie },
      client(),
    );
    expect(await accountOf('stand.in@example.test')).toMatchObject({
      user_kind: 'buyer',
      is_synthetic: true,
    });
  });

  it('is refused by name in production without a client', async () => {
    const none = buyerAuthContract({ ...deps, google: null });
    expect(await codeOf(none.googleStart('/'))).toBe('AUTH.GOOGLE_NOT_CONFIGURED');
  });
});
