import { ADMIN_ACCESS_COOKIE, ADMIN_PREFIX, ADMIN_REFRESH_COOKIE } from '@kalakar/contracts/admin';
import { sessionCookies, type ConsoleCookies } from '@kalakar/staff-bff';

export const COOKIES: ConsoleCookies = {
  access: ADMIN_ACCESS_COOKIE,
  refresh: ADMIN_REFRESH_COOKIE,
  prefix: ADMIN_PREFIX,
};

export const { set: setSession, clear: clearSession } = sessionCookies(COOKIES);
