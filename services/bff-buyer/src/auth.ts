import {
  cookieValue,
  type BffRequest,
  type BffResponse,
  type BuyerAuthContract,
  type ClientInfo,
  type TokenPair,
} from '@kalakar/contracts';
import {
  BUYER_ACCESS_COOKIE,
  BUYER_GOOGLE_COOKIE,
  BUYER_PREFIX,
  BUYER_REFRESH_COOKIE,
  type BuyerSignInProblem,
} from '@kalakar/contracts/buyer';
import { Personal } from '@kalakar/privacy';

const AUTH_PATH = BUYER_PREFIX + '/auth';
const GOOGLE_PATH = AUTH_PATH + '/google';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const COOKIE = /^[A-Za-z0-9_-]{1,2000}$/;

/** Lax, not Strict: Google's answer arrives as a navigation from Google's own site. */
function cookie(name: string, value: string, path: string, expires: Date): string {
  return [
    name + '=' + value,
    'Path=' + path,
    'Expires=' + expires.toUTCString(),
    'Secure',
    'HttpOnly',
    'SameSite=Lax',
  ].join('; ');
}
const expired = new Date(0);
const clearGoogle = cookie(BUYER_GOOGLE_COOKIE, '', GOOGLE_PATH, expired);
const clearSession = [
  cookie(BUYER_ACCESS_COOKIE, '', BUYER_PREFIX, expired),
  cookie(BUYER_REFRESH_COOKIE, '', AUTH_PATH, expired),
];
const sessionCookies = (pair: TokenPair) => [
  cookie(BUYER_ACCESS_COOKIE, pair.accessToken, BUYER_PREFIX, pair.accessExpiresAt),
  cookie(
    BUYER_REFRESH_COOKIE,
    pair.refreshToken,
    AUTH_PATH,
    pair.refreshExpiresAt ?? pair.sessionExpiresAt,
  ),
];

const problem = (status: number, title: string, code?: string): BffResponse => ({
  status,
  body: { type: 'about:blank', title, status, ...(code === undefined ? {} : { code }) },
  headers: { 'content-type': 'application/problem+json', 'cache-control': 'no-store' },
});
const redirect = (location: string, setCookie: readonly string[] = []): BffResponse => ({
  status: 303,
  headers: { location, 'cache-control': 'no-store', 'set-cookie': setCookie },
});

/** What went wrong at Google's door, as the sign-in page words it. Anything else is ours. */
const PROBLEMS: Readonly<Record<string, BuyerSignInProblem>> = {
  'AUTH.GOOGLE_STATE': 'expired',
  'AUTH.GOOGLE_REFUSED': 'refused',
  'AUTH.GOOGLE_UNAVAILABLE': 'unavailable',
  'AUTH.EMAIL_NOT_VERIFIED': 'unverified',
  'AUTH.NOT_A_BUYER': 'not-a-buyer',
  'AUTH.GOOGLE_ACCOUNT_DIFFERS': 'other-google',
  'AUTH.GOOGLE_NOT_CONFIGURED': 'off',
  'AUTH.REFUSED': 'refused',
};
const codeOf = (error: unknown): string | undefined => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
};
const signInWith = (reason: BuyerSignInProblem) => `/sign-in?problem=${reason}`;

function clientOf(request: BffRequest): ClientInfo {
  return {
    correlationId: request.correlationId,
    ip: request.browser?.ip ?? null,
    userAgent: request.browser?.userAgent ?? null,
  };
}
const one = (request: BffRequest, key: string): string | undefined => {
  const value = request.query[key];
  return typeof value === 'string' ? value : value?.[0];
};

/** A change comes from the buyer site's own pages, by the browser's own word, or not at all. */
function fromTheSite(request: BffRequest, siteOrigin: string): boolean {
  const browser = request.browser;
  if (browser?.origin !== siteOrigin) return false;
  return browser.fetchSite === undefined || browser.fetchSite === 'same-origin';
}

/**
 * Signing in with Google, staying in and leaving (task 1.12, decision 0091). Every route but the
 * session and sign-out is public; what proves the browser is its own cookies.
 */
export function buyerAuthRoutes(auth: () => BuyerAuthContract, siteOrigin: string) {
  const routes: Record<string, { readonly isPublic: boolean; readonly run: Run }> = {
    'GET /auth/google/start': {
      isPublic: true,
      async run(request) {
        try {
          const start = await auth().googleStart(one(request, 'return') ?? '/');
          return redirect(start.url, [
            cookie(BUYER_GOOGLE_COOKIE, start.cookie, GOOGLE_PATH, start.cookieExpiresAt),
          ]);
        } catch (error) {
          const reason = PROBLEMS[codeOf(error) ?? ''];
          if (reason === undefined) throw error;
          return redirect(signInWith(reason));
        }
      },
    },
    'GET /auth/google/callback': {
      isPublic: true,
      async run(request) {
        // The person said no at Google, or Google said no: back to the page that explains.
        if (one(request, 'error') !== undefined) {
          return redirect(signInWith('cancelled'), [clearGoogle]);
        }
        const kept = cookieValue(request.browser?.cookie, BUYER_GOOGLE_COOKIE);
        const code = one(request, 'code');
        const state = one(request, 'state');
        if (kept === undefined || !COOKIE.test(kept) || !code || !state || !SECRET.test(state)) {
          return redirect(signInWith('expired'), [clearGoogle]);
        }
        try {
          const { pair, returnTo } = await auth().googleFinish(
            { code, state, cookie: kept },
            clientOf(request),
          );
          return redirect(returnTo, [clearGoogle, ...sessionCookies(pair)]);
        } catch (error) {
          const reason = PROBLEMS[codeOf(error) ?? ''];
          if (reason === undefined) throw error;
          return redirect(signInWith(reason), [clearGoogle]);
        }
      },
    },
    'GET /auth/google/stand-in': {
      isPublic: true,
      run(request) {
        const state = one(request, 'state') ?? '';
        if (!SECRET.test(state) || !standInOn(auth)) {
          return Promise.resolve(problem(404, 'not found'));
        }
        return Promise.resolve({
          status: 200,
          // Bytes: the gateway would send a string as JSON, quotes and all.
          body: Buffer.from(standInPage(state), 'utf8'),
          headers: {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'content-security-policy':
              "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
          },
        });
      },
    },
    'GET /auth/google/stand-in/continue': {
      isPublic: true,
      run(request) {
        const state = one(request, 'state') ?? '';
        const email = (one(request, 'email') ?? '').trim();
        const name = (one(request, 'name') ?? '').trim().slice(0, 120);
        if (!SECRET.test(state) || !standInOn(auth)) {
          return Promise.resolve(problem(404, 'not found'));
        }
        if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email)) {
          return Promise.resolve(redirect(`${GOOGLE_PATH}/stand-in?state=${state}`));
        }
        const code = auth().standInCode({
          email: Personal.of(email),
          ...(name === '' ? {} : { name: Personal.of(name) }),
          state,
        });
        const callback = new URLSearchParams({ code, state });
        return Promise.resolve(redirect(`${GOOGLE_PATH}/callback?${callback.toString()}`));
      },
    },
    'POST /auth/refresh': {
      isPublic: true,
      async run(request) {
        const token = cookieValue(request.browser?.cookie, BUYER_REFRESH_COOKIE);
        const refused = problem(401, 'Sign in again', 'AUTH.SESSION_OVER');
        const over = { ...refused, headers: { ...refused.headers, 'set-cookie': clearSession } };
        if (token === undefined || !SECRET.test(token)) return over;
        try {
          const pair = await auth().refresh(token, clientOf(request));
          return {
            status: 204,
            headers: { 'cache-control': 'no-store', 'set-cookie': sessionCookies(pair) },
          };
        } catch (error) {
          if (codeOf(error) !== 'AUTH.SESSION_OVER') throw error;
          return over;
        }
      },
    },
    'POST /auth/sign-out': {
      isPublic: false,
      async run(request) {
        await auth().signOut(callerOf(request));
        return {
          status: 204,
          headers: { 'cache-control': 'no-store', 'set-cookie': clearSession },
        };
      },
    },
    'GET /session': {
      isPublic: false,
      async run(request) {
        try {
          const session = await auth().session(callerOf(request));
          return {
            status: 200,
            body: {
              signedIn: true,
              userRef: session.userRef,
              sessionExpiresAt: session.sessionExpiresAt.toISOString(),
            },
            headers: { 'cache-control': 'no-store' },
          };
        } catch (error) {
          if (codeOf(error) !== 'AUTH.SESSION_OVER') throw error;
          return problem(401, 'Sign in again', 'AUTH.SESSION_OVER');
        }
      },
    },
    'GET /account': {
      isPublic: false,
      async run(request) {
        try {
          const profile = await auth().profile(callerOf(request));
          // The buyer's own values, to their own browser only: never kept by anything between.
          return {
            status: 200,
            body: {
              name: profile.name?.reveal() ?? null,
              email: profile.email?.reveal() ?? null,
            },
            headers: { 'cache-control': 'no-store, private' },
          };
        } catch (error) {
          if (codeOf(error) !== 'AUTH.SESSION_OVER') throw error;
          return problem(401, 'Sign in again', 'AUTH.SESSION_OVER');
        }
      },
    },
  };

  return {
    owns: (method: string, path: string) => routes[method + ' ' + path] !== undefined,
    isPublic: (method: string, path: string) => routes[method + ' ' + path]?.isPublic === true,
    async handle(request: BffRequest): Promise<BffResponse> {
      const route = routes[request.method + ' ' + request.path];
      if (route === undefined) return problem(404, 'not found');
      if (request.method !== 'GET' && !fromTheSite(request, siteOrigin)) {
        return problem(403, 'Request origin refused', 'BUYER.ORIGIN');
      }
      if (
        !route.isPublic &&
        (request.caller?.accountKind !== 'buyer' || !request.caller.sessionId)
      ) {
        return problem(401, 'Sign in again', 'AUTH.SESSION_OVER');
      }
      return route.run(request);
    },
  };
}

type Run = (request: BffRequest) => Promise<BffResponse>;

function callerOf(request: BffRequest) {
  const caller = request.caller;
  if (caller?.sessionId === undefined || caller.sessionId === null) {
    throw Object.assign(new Error('no session'), { code: 'AUTH.SESSION_OVER' });
  }
  return {
    actor: caller.actor,
    onBehalfOf: caller.onBehalfOf,
    sessionId: caller.sessionId,
    correlationId: request.correlationId,
    userAgentToken: caller.userAgentToken ?? null,
  };
}

/** Whether SVC-01 uses the development stand-in for Google (no client configured). */
function standInOn(auth: () => BuyerAuthContract): boolean {
  try {
    auth().standInCode({ email: Personal.of('probe@example.test'), state: '' });
    return true;
  } catch {
    return false;
  }
}

/** The stand-in's one page. Plain on purpose: it must never be taken for Google's. */
function standInPage(state: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Development stand-in for Google</title></head>
<body style="font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">
<h1 style="font-size:1.4rem">Development stand-in for Google</h1>
<p>There is no Google client in this environment, so this page plays Google. Every account made here
is a test account, and nothing here reaches Google.</p>
<form method="get" action="${GOOGLE_PATH}/stand-in/continue">
<input type="hidden" name="state" value="${state}">
<label for="email">Email address</label><br>
<input id="email" name="email" type="email" required autocomplete="off" style="font:inherit;width:100%;padding:.5rem;margin:.25rem 0 1rem">
<label for="name">Name on the account (optional)</label><br>
<input id="name" name="name" type="text" maxlength="120" autocomplete="off" style="font:inherit;width:100%;padding:.5rem;margin:.25rem 0 1rem">
<button type="submit" style="font:inherit;padding:.5rem 1rem">Continue as this address</button>
</form></body></html>`;
}
