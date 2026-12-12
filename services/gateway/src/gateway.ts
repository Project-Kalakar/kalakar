import {
  cookieValue,
  refuseEveryToken,
  type BrowserRequest,
  type AccessTokenVerifier,
  type Bff,
  type BffResponse,
  type CallerIdentity,
  type RawRequest,
} from '@kalakar/contracts';
import { isDisplayId, newId, toDisplayId } from '@kalakar/ids';

export interface GatewayRequest {
  readonly method: string;
  /** The path after `/api`, for example `/buyer/listings`. */
  readonly path: string;
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly body: unknown;
  readonly authorization: string | undefined;
  readonly browser?: BrowserRequest;
  readonly raw?: RawRequest;
  readonly correlationId: string | undefined;
}

export interface GatewayResponse extends BffResponse {
  readonly correlationId: string;
}

export interface GatewayOptions {
  readonly bffs: readonly Bff[];
  readonly verifier?: AccessTokenVerifier;
  /** A BFF threw: the caller sees only a 500 and the correlation ID. */
  readonly onError?: (bff: string, correlationId: string, error: unknown) => void;
}

/**
 * The HTTP edge: establishes who is calling, then routes to the BFF named by the first path
 * segment (plan §B3). Every route needs a caller unless its BFF declares it public.
 *
 * Rate limits come at stage 4 (checklist 4.05) and idempotency keys with the BFFs that need them:
 * no source gives a figure, and none is invented (plan §B14).
 */
export class Gateway {
  readonly #bffs: ReadonlyMap<string, Bff>;
  readonly #verifier: AccessTokenVerifier;
  readonly #onError: NonNullable<GatewayOptions['onError']>;

  constructor(options: GatewayOptions) {
    this.#bffs = new Map(options.bffs.map((bff) => [bff.name, bff]));
    if (this.#bffs.size !== options.bffs.length) throw new Error('two BFFs share a name');
    this.#verifier = options.verifier ?? refuseEveryToken;
    this.#onError = options.onError ?? (() => undefined);
  }

  async handle(request: GatewayRequest): Promise<GatewayResponse> {
    // Only a well-formed ID is accepted from outside: it is written to logs and audit rows.
    const given = request.correlationId;
    const correlationId =
      given !== undefined && isDisplayId('req', given) ? given : toDisplayId('req', newId('req'));
    return { ...(await this.#route(request, correlationId)), correlationId };
  }

  async #route(request: GatewayRequest, correlationId: string): Promise<BffResponse> {
    const [, name = '', rest] = /^\/([^/]*)(.*)$/.exec(request.path) ?? [];
    const path = rest === undefined || rest === '' ? '/' : rest;
    const bff = this.#bffs.get(name);
    if (bff === undefined) return problem(404, 'not found');
    // A path that another layer could read as a different path is refused, so that what was
    // checked for being public is what is handled.
    if (/(^|\/)\.\.?(\/|$)|\/\/|%2f|%5c|\\/i.test(path)) return problem(400, 'bad path');

    try {
      const publicRoute = bff.isPublic(request.method, path);
      const cookie =
        bff.accessCookie === undefined || publicRoute
          ? undefined
          : cookieValue(request.browser?.cookie, bff.accessCookie);
      const authorization =
        bff.accessCookie === undefined
          ? request.authorization
          : cookie === undefined
            ? undefined
            : 'Bearer ' + cookie;
      const caller = await this.#caller(authorization);
      // A bad token is refused everywhere, so a client learns at once that it has expired.
      if (caller === 'refused')
        return problem(401, 'invalid token', { 'www-authenticate': 'Bearer' });
      if (caller === null && !publicRoute) {
        return problem(401, 'authentication required', { 'www-authenticate': 'Bearer' });
      }
      const { method, query, body, browser, raw } = request;
      return await bff.handle({
        method,
        path,
        query,
        body,
        caller,
        correlationId,
        ...(browser === undefined ? {} : { browser }),
        ...(raw === undefined || bff.wantsRaw !== true ? {} : { raw }),
      });
    } catch (error) {
      this.#onError(name, correlationId, error);
      return problem(500, 'internal error');
    }
  }

  async #caller(authorization: string | undefined): Promise<CallerIdentity | null | 'refused'> {
    if (authorization === undefined) return null;
    const token = /^Bearer ([A-Za-z0-9._~+/-]+=*)$/i.exec(authorization)?.[1];
    if (token === undefined) return 'refused';
    try {
      return (await this.#verifier.verify(token)) ?? 'refused';
    } catch {
      return 'refused'; // a verifier that cannot decide refuses
    }
  }
}

function problem(
  status: number,
  title: string,
  headers: Readonly<Record<string, string>> = {},
): BffResponse {
  return { status, body: { status, title }, headers };
}
