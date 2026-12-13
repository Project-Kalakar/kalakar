import {
  cookieValue,
  type BffRequest,
  type BffResponse,
  type ClientInfo,
  type StaffContract,
  type TokenPair,
} from '@kalakar/contracts';
import { staffSessionOperations } from '@kalakar/contracts/admin';
import { Personal } from '@kalakar/privacy';
import { operationsOf, staffCaller, type Route } from './operation.js';
import { accessProblem, problem } from './problems.js';

/** A console's own two cookies, under its own path: one console's session is never another's. */
export interface ConsoleCookies {
  readonly access: string;
  readonly refresh: string;
  /** `/api/admin`, `/api/ops`. */
  readonly prefix: string;
}

function cookie(name: string, value: string, path: string, expires: Date): string {
  return [
    name + '=' + value,
    'Path=' + path,
    'Expires=' + expires.toUTCString(),
    'Secure',
    'HttpOnly',
    'SameSite=Strict',
  ].join('; ');
}

export function sessionCookies({ access, refresh, prefix }: ConsoleCookies) {
  const authPath = prefix + '/auth';
  return {
    set: (pair: TokenPair): BffResponse => ({
      status: 204,
      headers: {
        'set-cookie': [
          cookie(access, pair.accessToken, prefix, pair.accessExpiresAt),
          cookie(refresh, pair.refreshToken, authPath, pair.sessionExpiresAt),
        ],
      },
    }),
    clear: (response: BffResponse): BffResponse => {
      const expired = new Date(0);
      return {
        ...response,
        headers: {
          ...response.headers,
          'set-cookie': [
            cookie(access, '', prefix, expired),
            cookie(refresh, '', authPath, expired),
          ],
        },
      };
    },
  };
}

export function clientOf(request: BffRequest): ClientInfo {
  return {
    correlationId: request.correlationId,
    ip: request.browser?.ip ?? null,
    userAgent: request.browser?.userAgent ?? null,
  };
}

/** Signing in, staying in, stepping up and leaving: the same for every staff console. */
export function sessionRoutes(
  staff: () => StaffContract,
  cookies: ConsoleCookies,
  badInput: string,
): readonly Route[] {
  const operation = operationsOf(staffSessionOperations, badInput);
  const { set, clear } = sessionCookies(cookies);
  return [
    operation('session', async (_input, _request, caller) => {
      const session = await staff().consoleSession(staffCaller(caller));
      return {
        body: {
          ...session,
          elevatedUntil: session.elevatedUntil?.toISOString() ?? null,
          sessionExpiresAt: session.sessionExpiresAt.toISOString(),
          permissions: [...session.permissions],
        },
      };
    }),
    operation('signIn', async (input, request) => {
      const pair = await staff().signIn(
        {
          email: Personal.of(input.email),
          password: Personal.of(input.password),
          code: input.code,
        },
        clientOf(request),
      );
      return { response: set(pair) };
    }),
    operation('refresh', async (_input, request) => {
      const token = cookieValue(request.browser?.cookie, cookies.refresh);
      if (token === undefined || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        return { response: clear(problem(401, 'Sign in again', { code: 'AUTH.SESSION_OVER' })) };
      }
      try {
        return { response: set(await staff().refresh(token, clientOf(request))) };
      } catch (error) {
        const response = accessProblem(error);
        if (response?.status !== 401) throw error;
        return { response: clear(response) };
      }
    }),
    operation('stepUp', async (input, _request, caller) => {
      const result = await staff().stepUp(staffCaller(caller), input);
      return { body: { elevatedUntil: result.elevatedUntil.toISOString() } };
    }),
    operation('signOut', async (_input, _request, caller) => {
      await staff().signOut(staffCaller(caller));
      return { response: clear({ status: 204 }) };
    }),
  ];
}
