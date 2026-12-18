import { describe, expect, it } from '@jest/globals';
import type {
  BffRequest,
  BffResponse,
  BrowserRequest,
  BuyerAuthContract,
  CallerIdentity,
  TokenPair,
} from '@kalakar/contracts';
import { buyerAccount, buyerSession } from '@kalakar/contracts/buyer';
import { Personal } from '@kalakar/privacy';
import { buyerAuthRoutes } from '../../src/auth.js';

// Identity is played; every token and address is invented (plan §B14).
const SITE = 'http://localhost:3100';
const STATE = 's'.repeat(43);
const REFRESH = 'r'.repeat(43);
const coded = (code: string) => Object.assign(new Error(code), { code });

const PAIR: TokenPair = {
  accessToken: 'access.token.signed',
  accessExpiresAt: new Date('2026-12-16T06:15:00Z'),
  refreshToken: 'n'.repeat(43),
  sessionExpiresAt: new Date('2027-03-16T06:00:00Z'),
  refreshExpiresAt: new Date('2027-01-15T06:00:00Z'),
};

interface Played {
  readonly calls: string[];
  readonly auth: BuyerAuthContract;
}
function played(over: Partial<BuyerAuthContract> = {}): Played {
  const calls: string[] = [];
  const auth: BuyerAuthContract = {
    googleStart(returnTo) {
      calls.push(`start ${returnTo}`);
      return Promise.resolve({
        url: 'https://accounts.google.com/o/oauth2/v2/auth?state=' + STATE,
        cookie: 'pending-cookie',
        cookieExpiresAt: new Date('2026-12-16T06:10:00Z'),
      });
    },
    googleFinish(input) {
      calls.push(`finish ${input.code} ${input.state} ${input.cookie}`);
      return Promise.resolve({ pair: PAIR, returnTo: '/pieces/a-shawl' });
    },
    standInCode: () => {
      throw coded('AUTH.STAND_IN_ONLY');
    },
    refresh(token) {
      calls.push(`refresh ${token}`);
      return Promise.resolve(PAIR);
    },
    signOut(caller) {
      calls.push(`sign-out ${caller.sessionId}`);
      return Promise.resolve();
    },
    session: (caller) =>
      Promise.resolve({
        userRef: caller.actor,
        isSynthetic: true,
        sessionExpiresAt: PAIR.sessionExpiresAt,
      }),
    profile(caller) {
      calls.push(`profile ${caller.actor}`);
      return Promise.resolve({ name: Personal.of('Sample Buyer'), email: null });
    },
    ...over,
  };
  return { calls, auth };
}

const BUYER: CallerIdentity = {
  actor: 'user_0' + 'A'.repeat(25),
  onBehalfOf: null,
  sessionId: '019fb970-b840-7000-8000-000000000123',
  accountKind: 'buyer',
};
const browser = (over: Partial<BrowserRequest> = {}): BrowserRequest => ({
  cookie: undefined,
  host: 'localhost:3100',
  origin: SITE,
  fetchSite: 'same-origin',
  adminRequest: false,
  ip: null,
  userAgent: null,
  ...over,
});
const request = (
  method: string,
  path: string,
  given: {
    query?: Record<string, string>;
    browser?: Partial<BrowserRequest>;
    caller?: CallerIdentity | null;
  } = {},
): BffRequest => ({
  method,
  path,
  query: given.query ?? {},
  body: undefined,
  caller: given.caller ?? null,
  browser: browser(given.browser),
  correlationId: 'req_0' + 'B'.repeat(25),
});
const cookies = (response: BffResponse) => {
  const header = response.headers?.['set-cookie'];
  return typeof header === 'string' ? [header] : [...(header ?? [])];
};
const location = (response: BffResponse) => response.headers?.['location'];
const codeOf = (response: BffResponse) => (response.body as { code?: string } | undefined)?.code;

describe("the buyer site's sign-in routes (decision 0091)", () => {
  it('says which routes need a buyer', () => {
    const { auth } = played();
    const routes = buyerAuthRoutes(() => auth, SITE);
    expect(routes.isPublic('GET', '/auth/google/start')).toBe(true);
    expect(routes.isPublic('GET', '/auth/google/callback')).toBe(true);
    expect(routes.isPublic('POST', '/auth/refresh')).toBe(true);
    expect(routes.isPublic('POST', '/auth/sign-out')).toBe(false);
    expect(routes.isPublic('GET', '/session')).toBe(false);
    expect(routes.owns('GET', '/home')).toBe(false);
  });

  it('sends the browser to Google, keeping the pending cookie for the Google path only, Lax', async () => {
    const { auth, calls } = played();
    const response = await buyerAuthRoutes(() => auth, SITE).handle(
      request('GET', '/auth/google/start', { query: { return: '/pieces/a-shawl' } }),
    );
    expect(response.status).toBe(303);
    expect(location(response)).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=' + STATE);
    expect(cookies(response)).toEqual([
      'klk_buyer_google=pending-cookie; Path=/api/buyer/auth/google; ' +
        'Expires=Wed, 16 Dec 2026 06:10:00 GMT; Secure; HttpOnly; SameSite=Lax',
    ]);
    expect(calls).toEqual(['start /pieces/a-shawl']);
  });

  it('explains on the sign-in page when sign-in is off, and lets anything else be a fault', async () => {
    const off = played({ googleStart: () => Promise.reject(coded('AUTH.GOOGLE_NOT_CONFIGURED')) });
    const response = await buyerAuthRoutes(() => off.auth, SITE).handle(
      request('GET', '/auth/google/start'),
    );
    expect(location(response)).toBe('/sign-in?problem=off');
    const broken = played({ googleStart: () => Promise.reject(new Error('database down')) });
    await expect(
      buyerAuthRoutes(() => broken.auth, SITE).handle(request('GET', '/auth/google/start')),
    ).rejects.toThrow('database down');
  });

  it("signs in on Google's answer: both session cookies, the pending one cleared, back where it began", async () => {
    const { auth, calls } = played();
    const response = await buyerAuthRoutes(() => auth, SITE).handle(
      request('GET', '/auth/google/callback', {
        query: { code: 'google-code', state: STATE },
        browser: {
          cookie: 'klk_buyer_google=pending-cookie',
          origin: undefined,
          fetchSite: 'cross-site',
        },
      }),
    );
    expect(response.status).toBe(303);
    expect(location(response)).toBe('/pieces/a-shawl');
    expect(cookies(response)).toEqual([
      'klk_buyer_google=; Path=/api/buyer/auth/google; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Lax',
      'klk_buyer_access=access.token.signed; Path=/api/buyer; Expires=Wed, 16 Dec 2026 06:15:00 GMT; Secure; HttpOnly; SameSite=Lax',
      `klk_buyer_refresh=${'n'.repeat(43)}; Path=/api/buyer/auth; Expires=Fri, 15 Jan 2027 06:00:00 GMT; Secure; HttpOnly; SameSite=Lax`,
    ]);
    expect(calls).toEqual([`finish google-code ${STATE} pending-cookie`]);
  });

  it.each([
    ['no pending cookie', { code: 'c', state: STATE }, undefined, 'expired'],
    ['a state of another shape', { code: 'c', state: 'short' }, 'klk_buyer_google=p', 'expired'],
    ['no code', { state: STATE }, 'klk_buyer_google=p', 'expired'],
    [
      'the person saying no at Google',
      { error: 'access_denied', state: STATE },
      'klk_buyer_google=p',
      'cancelled',
    ],
  ])(
    'sends %s back to the sign-in page without asking identity',
    async (_n, query, cookie, reason) => {
      const { auth, calls } = played();
      const response = await buyerAuthRoutes(() => auth, SITE).handle(
        request('GET', '/auth/google/callback', { query, browser: { cookie } }),
      );
      expect(location(response)).toBe(`/sign-in?problem=${reason}`);
      expect(cookies(response)[0]).toMatch(/^klk_buyer_google=;/);
      expect(calls).toEqual([]);
    },
  );

  it.each([
    ['AUTH.GOOGLE_STATE', 'expired'],
    ['AUTH.GOOGLE_REFUSED', 'refused'],
    ['AUTH.GOOGLE_UNAVAILABLE', 'unavailable'],
    ['AUTH.EMAIL_NOT_VERIFIED', 'unverified'],
    ['AUTH.NOT_A_BUYER', 'not-a-buyer'],
    ['AUTH.GOOGLE_ACCOUNT_DIFFERS', 'other-google'],
    ['AUTH.REFUSED', 'refused'],
  ])("words identity's %s as %s", async (code, reason) => {
    const { auth } = played({ googleFinish: () => Promise.reject(coded(code)) });
    const response = await buyerAuthRoutes(() => auth, SITE).handle(
      request('GET', '/auth/google/callback', {
        query: { code: 'c', state: STATE },
        browser: { cookie: 'klk_buyer_google=p' },
      }),
    );
    expect(location(response)).toBe(`/sign-in?problem=${reason}`);
    expect(cookies(response)).toHaveLength(1);
  });

  it('serves the stand-in only where identity uses it, and passes its address on as a code', async () => {
    const none = played();
    const routes = buyerAuthRoutes(() => none.auth, SITE);
    expect(
      (await routes.handle(request('GET', '/auth/google/stand-in', { query: { state: STATE } })))
        .status,
    ).toBe(404);
    const standIn = played({ standInCode: ({ email }) => `stand-in.${email.reveal()}` });
    const on = buyerAuthRoutes(() => standIn.auth, SITE);
    const page = await on.handle(
      request('GET', '/auth/google/stand-in', { query: { state: STATE } }),
    );
    expect(page.status).toBe(200);
    expect(page.headers?.['content-type']).toBe('text/html; charset=utf-8');
    // A string body would leave the gateway as JSON, its quotes escaped, and the form would break.
    expect(page.body).toBeInstanceOf(Uint8Array);
    expect(String(page.body)).toContain(`name="state" value="${STATE}"`);
    expect(String(page.body)).toContain('Every account made here');
    expect(
      (await on.handle(request('GET', '/auth/google/stand-in', { query: { state: '"><script>' } })))
        .status,
    ).toBe(404);
    const going = await on.handle(
      request('GET', '/auth/google/stand-in/continue', {
        query: { state: STATE, email: 'test.buyer@example.test' },
      }),
    );
    expect(location(going)).toBe(
      `/api/buyer/auth/google/callback?code=stand-in.test.buyer%40example.test&state=${STATE}`,
    );
    const again = await on.handle(
      request('GET', '/auth/google/stand-in/continue', { query: { state: STATE, email: 'no' } }),
    );
    expect(location(again)).toBe(`/api/buyer/auth/google/stand-in?state=${STATE}`);
  });

  it('renews from the refresh cookie, from the site itself only', async () => {
    const { auth, calls } = played();
    const routes = buyerAuthRoutes(() => auth, SITE);
    const renewed = await routes.handle(
      request('POST', '/auth/refresh', { browser: { cookie: `klk_buyer_refresh=${REFRESH}` } }),
    );
    expect(renewed.status).toBe(204);
    expect(cookies(renewed)).toHaveLength(2);
    expect(calls).toEqual([`refresh ${REFRESH}`]);
    for (const refused of [
      { origin: 'https://evil.example.test' },
      { origin: undefined },
      { fetchSite: 'cross-site' },
    ]) {
      const response = await routes.handle(
        request('POST', '/auth/refresh', {
          browser: { cookie: `klk_buyer_refresh=${REFRESH}`, ...refused },
        }),
      );
      expect([response.status, codeOf(response)]).toEqual([403, 'BUYER.ORIGIN']);
    }
    expect(calls).toHaveLength(1);
  });

  it('clears both cookies when the session is over, and lets anything else be a fault', async () => {
    const over = played({ refresh: () => Promise.reject(coded('AUTH.SESSION_OVER')) });
    const routes = buyerAuthRoutes(() => over.auth, SITE);
    for (const cookie of [`klk_buyer_refresh=${REFRESH}`, undefined, 'klk_buyer_refresh=short']) {
      const response = await routes.handle(
        request('POST', '/auth/refresh', { browser: { cookie } }),
      );
      expect([response.status, codeOf(response)]).toEqual([401, 'AUTH.SESSION_OVER']);
      expect(cookies(response).map((c) => c.split(';')[0])).toEqual([
        'klk_buyer_access=',
        'klk_buyer_refresh=',
      ]);
    }
    const broken = played({ refresh: () => Promise.reject(new Error('down')) });
    await expect(
      buyerAuthRoutes(() => broken.auth, SITE).handle(
        request('POST', '/auth/refresh', { browser: { cookie: `klk_buyer_refresh=${REFRESH}` } }),
      ),
    ).rejects.toThrow('down');
  });

  it('gives the session and signs out for a buyer, and for nobody else', async () => {
    const { auth, calls } = played();
    const routes = buyerAuthRoutes(() => auth, SITE);
    const session = await routes.handle(request('GET', '/session', { caller: BUYER }));
    expect(session.status).toBe(200);
    expect(buyerSession.parse(session.body)).toEqual({
      signedIn: true,
      userRef: BUYER.actor,
      sessionExpiresAt: '2027-03-16T06:00:00.000Z',
    });
    for (const caller of [
      null,
      { ...BUYER, accountKind: 'staff' as const },
      { ...BUYER, sessionId: null },
    ]) {
      expect((await routes.handle(request('GET', '/session', { caller }))).status).toBe(401);
      expect((await routes.handle(request('POST', '/auth/sign-out', { caller }))).status).toBe(401);
    }
    const out = await routes.handle(request('POST', '/auth/sign-out', { caller: BUYER }));
    expect(out.status).toBe(204);
    expect(cookies(out).map((c) => c.split(';')[0])).toEqual([
      'klk_buyer_access=',
      'klk_buyer_refresh=',
    ]);
    expect(calls).toEqual([`sign-out ${BUYER.sessionId ?? ''}`]);
  });

  it("gives the buyer their own name and address, never kept, and nobody else's (0101)", async () => {
    const { auth, calls } = played();
    const routes = buyerAuthRoutes(() => auth, SITE);
    expect(routes.isPublic('GET', '/account')).toBe(false);
    const mine = await routes.handle(request('GET', '/account', { caller: BUYER }));
    expect(mine.status).toBe(200);
    expect(buyerAccount.parse(mine.body)).toEqual({ name: 'Sample Buyer', email: null });
    expect(mine.headers?.['cache-control']).toBe('no-store, private');
    expect(calls).toEqual([`profile ${BUYER.actor}`]);
    for (const caller of [null, { ...BUYER, accountKind: 'staff' as const }]) {
      expect((await routes.handle(request('GET', '/account', { caller }))).status).toBe(401);
    }
    expect(calls).toHaveLength(1);
    const over = await buyerAuthRoutes(
      () => played({ profile: () => Promise.reject(coded('AUTH.SESSION_OVER')) }).auth,
      SITE,
    ).handle(request('GET', '/account', { caller: BUYER }));
    expect([over.status, codeOf(over)]).toEqual([401, 'AUTH.SESSION_OVER']);
    // Anything else is a fault of ours, not a reason to sign the buyer out (AI62).
    await expect(
      buyerAuthRoutes(
        () => played({ profile: () => Promise.reject(new Error('vault down')) }).auth,
        SITE,
      ).handle(request('GET', '/account', { caller: BUYER })),
    ).rejects.toThrow('vault down');
  });

  it('passes the name typed on the stand-in page on, and none when none was typed (AI64)', async () => {
    const given: { email: string; name: string | null }[] = [];
    const standIn = played({
      standInCode: ({ email, name }) => {
        given.push({ email: email.reveal(), name: name?.reveal() ?? null });
        return 'stand-in.code';
      },
    });
    const on = buyerAuthRoutes(() => standIn.auth, SITE);
    for (const name of ['  Sample Named Buyer ', '', undefined]) {
      await on.handle(
        request('GET', '/auth/google/stand-in/continue', {
          query: {
            state: STATE,
            email: 'test.buyer@example.test',
            ...(name === undefined ? {} : { name }),
          },
        }),
      );
    }
    // The route asks first whether the stand-in is in use, with a probe address of its own.
    expect(given.filter(({ email }) => email === 'test.buyer@example.test')).toEqual([
      { email: 'test.buyer@example.test', name: 'Sample Named Buyer' },
      { email: 'test.buyer@example.test', name: null },
      { email: 'test.buyer@example.test', name: null },
    ]);
  });

  it('answers 401 to a session that ended between the gateway and identity', async () => {
    const { auth } = played({ session: () => Promise.reject(coded('AUTH.SESSION_OVER')) });
    const response = await buyerAuthRoutes(() => auth, SITE).handle(
      request('GET', '/session', { caller: BUYER }),
    );
    expect([response.status, codeOf(response)]).toEqual([401, 'AUTH.SESSION_OVER']);
  });
});
