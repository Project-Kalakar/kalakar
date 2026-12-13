import type { Bff, BffRequest, BffResponse, BrowserRequest } from '@kalakar/contracts';
import type { Route } from './operation.js';
import { accessProblem, problem } from './problems.js';

/** A change comes from the console's own page, by every sign of it, or it is refused. */
function sameOrigin(request: BffRequest, marked: (browser: BrowserRequest) => boolean): boolean {
  const browser = request.browser;
  if (browser === undefined || !marked(browser)) return false;
  if (browser.fetchSite !== undefined && browser.fetchSite !== 'same-origin') return false;
  if (browser.origin === undefined) return true; // A non-browser client can supply the header.
  try {
    const origin = new URL(browser.origin);
    return origin.host === browser.host && origin.origin === browser.origin;
  } catch {
    return false;
  }
}

/**
 * A backend for one staff console: its routes, each for a signed-in member of staff unless it says
 * otherwise, and every refusal as words. What is not a refusal goes up, to the log.
 */
export function staffBff(options: {
  readonly name: string;
  readonly accessCookie: string;
  readonly routes: readonly Route[];
  /** Whether the request carries this console's own header. */
  readonly marked: (browser: BrowserRequest) => boolean;
  readonly codes: { readonly origin: string; readonly staff: string };
  /** The console's own refusals, beside the ones every console meets. */
  readonly problemOf: (error: unknown) => BffResponse | undefined;
}): Bff {
  const routes = new Map(options.routes.map((route) => [route.key, route]));
  if (routes.size !== options.routes.length) throw new Error('two routes share a method and path');
  return {
    name: options.name,
    accessCookie: options.accessCookie,
    isPublic: (method, path) => routes.get(method + ' ' + path)?.isPublic === true,
    async handle(request) {
      const route = routes.get(request.method + ' ' + request.path);
      if (route === undefined) return problem(404, 'Page not found');
      if (request.method !== 'GET' && !sameOrigin(request, options.marked)) {
        return problem(403, 'Request origin refused', { code: options.codes.origin });
      }
      const { caller, correlationId } = request;
      if (!route.isPublic && (caller?.accountKind !== 'staff' || caller.sessionId === null)) {
        return problem(403, 'A staff session is required', { code: options.codes.staff });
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
        const response = accessProblem(error) ?? options.problemOf(error);
        if (response === undefined) throw error;
        return response;
      }
    },
  };
}
