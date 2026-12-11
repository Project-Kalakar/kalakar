import {
  STAFF,
  cookieValue,
  type Bff,
  type BffRequest,
  type ClientInfo,
  type ContractResolver,
} from '@kalakar/contracts';
import { ADMIN_ACCESS_COOKIE, ADMIN_REFRESH_COOKIE } from '@kalakar/contracts/admin';
import { Personal } from '@kalakar/privacy';
import { clearSession, setSession } from './cookies.js';
import { domainProblem, problem } from './problems.js';
import { operation, staffCaller, type Route } from './operation.js';
import { staffRoutes } from './staff.js';
import { rightsRoutes } from './rights.js';
import { auditRoutes } from './audit.js';
import { approvalRoutes } from './approvals.js';
import { mediaRoutes } from './media.js';
import { artisanRoutes } from './artisan.js';
import { pieceRoutes } from './piece.js';
import { provenanceRoutes } from './provenance.js';
import { catalogueRoutes } from './catalogue.js';

function client(request: BffRequest): ClientInfo {
  return {
    correlationId: request.correlationId,
    ip: request.browser?.ip ?? null,
    userAgent: request.browser?.userAgent ?? null,
  };
}

function sameOrigin(request: BffRequest): boolean {
  const browser = request.browser;
  if (browser?.adminRequest !== true) return false;
  if (browser.fetchSite !== undefined && browser.fetchSite !== 'same-origin') return false;
  if (browser.origin === undefined) return true; // A non-browser client can supply the header.
  try {
    const origin = new URL(browser.origin);
    return origin.host === browser.host && origin.origin === browser.origin;
  } catch {
    return false;
  }
}

export function adminBff(contracts: ContractResolver): Bff {
  const staff = () => contracts.resolve(STAFF);
  const operations: Route[] = [
    ...staffRoutes(staff),
    ...rightsRoutes(contracts),
    ...auditRoutes(contracts),
    ...approvalRoutes(staff),
    ...mediaRoutes(contracts),
    ...artisanRoutes(contracts),
    ...pieceRoutes(contracts),
    ...provenanceRoutes(contracts),
    ...catalogueRoutes(contracts),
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
        client(request),
      );
      return { response: setSession(pair) };
    }),
    operation('acceptInvitation', async (input, request) => ({
      body: await staff().acceptInvitation(
        {
          token: input.token,
          password: Personal.of(input.password),
          fullName: Personal.of(input.fullName),
        },
        client(request),
      ),
    })),
    operation('completeEnrolment', async (input, request) => {
      await staff().completeEnrolment(
        {
          email: Personal.of(input.email),
          password: Personal.of(input.password),
          code: input.code,
          ...(input.newPassword === undefined
            ? {}
            : { newPassword: Personal.of(input.newPassword) }),
        },
        client(request),
      );
      return { body: null };
    }),
    operation('refresh', async (_input, request) => {
      const token = cookieValue(request.browser?.cookie, ADMIN_REFRESH_COOKIE);
      if (token === undefined || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
        return {
          response: clearSession(problem(401, 'Sign in again', { code: 'AUTH.SESSION_OVER' })),
        };
      }
      try {
        return { response: setSession(await staff().refresh(token, client(request))) };
      } catch (error) {
        const response = domainProblem(error);
        if (response?.status !== 401) throw error;
        return { response: clearSession(response) };
      }
    }),
    operation('stepUp', async (input, _request, caller) => {
      const result = await staff().stepUp(staffCaller(caller), input);
      return { body: { elevatedUntil: result.elevatedUntil.toISOString() } };
    }),
    operation('signOut', async (_input, _request, caller) => {
      await staff().signOut(staffCaller(caller));
      return { response: clearSession({ status: 204 }) };
    }),
  ];
  const routes = new Map(operations.map((route) => [route.key, route]));

  return {
    name: 'admin',
    accessCookie: ADMIN_ACCESS_COOKIE,
    isPublic: (method, path) => routes.get(method + ' ' + path)?.isPublic === true,
    async handle(request) {
      const route = routes.get(request.method + ' ' + request.path);
      if (route === undefined) return problem(404, 'Page not found');
      if (request.method !== 'GET' && !sameOrigin(request)) {
        return problem(403, 'Request origin refused', { code: 'ADMIN.ORIGIN_REFUSED' });
      }
      const { caller, correlationId } = request;
      if (!route.isPublic && (caller?.accountKind !== 'staff' || caller.sessionId === null)) {
        return problem(403, 'A staff session is required', { code: 'ADMIN.STAFF_REQUIRED' });
      }
      try {
        return await route.run(
          request,
          caller?.sessionId
            ? {
                actor: caller.actor,
                onBehalfOf: caller.onBehalfOf,
                sessionId: caller.sessionId,
                correlationId,
                userAgentToken: caller.userAgentToken ?? null,
              }
            : null,
        );
      } catch (error) {
        const response = domainProblem(error);
        if (response === undefined) throw error;
        return response;
      }
    },
  };
}
