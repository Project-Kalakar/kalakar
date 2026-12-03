import type { BffResponse, TokenPair } from '@kalakar/contracts';
import { ADMIN_ACCESS_COOKIE, ADMIN_PREFIX, ADMIN_REFRESH_COOKIE } from '@kalakar/contracts/admin';

const AUTH_PATH = ADMIN_PREFIX + '/auth';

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

export function setSession(pair: TokenPair): BffResponse {
  return {
    status: 204,
    headers: {
      'set-cookie': [
        cookie(ADMIN_ACCESS_COOKIE, pair.accessToken, ADMIN_PREFIX, pair.accessExpiresAt),
        cookie(ADMIN_REFRESH_COOKIE, pair.refreshToken, AUTH_PATH, pair.sessionExpiresAt),
      ],
    },
  };
}

export function clearSession(response: BffResponse): BffResponse {
  const expired = new Date(0);
  return {
    ...response,
    headers: {
      ...response.headers,
      'set-cookie': [
        cookie(ADMIN_ACCESS_COOKIE, '', ADMIN_PREFIX, expired),
        cookie(ADMIN_REFRESH_COOKIE, '', AUTH_PATH, expired),
      ],
    },
  };
}
