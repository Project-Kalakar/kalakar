import type { Personal } from '@kalakar/privacy';

/** Who is calling, as the gateway established it. */
export interface CallerIdentity {
  /** `user_…`, the person acting. */
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly sessionId: string | null;
  readonly accountKind?: 'staff' | 'buyer' | 'artisan' | 'corporate_contact';
  /** The vault token of their browser, for the audit record. */
  readonly userAgentToken?: string | null;
}

export interface BrowserRequest {
  readonly range?: string;
  readonly cookie: string | undefined;
  readonly host: string | undefined;
  readonly origin: string | undefined;
  readonly fetchSite: string | undefined;
  readonly adminRequest: boolean;
  /** The hub console's own header. */
  readonly opsRequest?: boolean;
  readonly ip: Personal | null;
  readonly userAgent: Personal | null;
}

/** Refuse ambiguous duplicate cookies. Session secrets already use the URL-safe alphabet. */
export function cookieValue(header: string | undefined, name: string): string | undefined {
  const prefix = name + '=';
  const matches = header
    ?.split(';')
    .map((item) => item.trim())
    .filter((item) => item.startsWith(prefix));
  return matches?.length === 1 ? matches[0]?.slice(prefix.length) : undefined;
}

/** A request as it was sent: what a signature over the body is checked against. */
export interface RawRequest {
  readonly body: Uint8Array;
  readonly header: (name: string) => string | undefined;
}

export interface BffRequest {
  readonly method: string;
  /** The path after the BFF's own prefix, always starting with `/`. */
  readonly path: string;
  readonly query: Readonly<Record<string, string | readonly string[]>>;
  readonly body: unknown;
  /** Null only on a route the BFF declares public. */
  readonly caller: CallerIdentity | null;
  readonly browser?: BrowserRequest;
  /** Only for a BFF that declares `wantsRaw`: another company's signed call to us. */
  readonly raw?: RawRequest;
  /** `req_…`, constant across everything this request causes (DM-00 §16). */
  readonly correlationId: string;
}

export interface BffResponse {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string | readonly string[]>>;
}

/** A backend for one app, reached only through the gateway. */
export interface Bff {
  /** The first path segment after `/api/`, for example `buyer`. */
  readonly name: string;
  /** Browser-only BFFs can ask the gateway to authenticate a scoped access cookie. */
  readonly accessCookie?: string;
  /** It checks signatures over the exact bytes sent (plan §B7's inbound webhooks). */
  readonly wantsRaw?: true;
  /** Routes needing no caller. Everything else needs one; there is no other way to be public. */
  readonly isPublic: (method: string, path: string) => boolean;
  readonly handle: (request: BffRequest) => Promise<BffResponse>;
}

/**
 * Turns a bearer token into a caller, or null for any token that is not acceptable. SVC-01
 * provides it (stage 1); until then every token is refused.
 */
export interface AccessTokenVerifier {
  readonly verify: (token: string) => Promise<CallerIdentity | null>;
}

export const refuseEveryToken: AccessTokenVerifier = { verify: () => Promise.resolve(null) };
