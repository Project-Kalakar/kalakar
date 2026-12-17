import { createHash } from 'node:crypto';
import { buyerSiteOrigin, environment } from '@kalakar/contracts';
import { Personal } from '@kalakar/privacy';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { IdentityError } from '../domain/errors.js';

type Env = Readonly<Record<string, string | undefined>>;

/** What Google vouches for, once its ID token has been checked. */
export interface GoogleClaims {
  /** Google's own ID for the person: stable, never reused, not personal on its own. */
  readonly subject: string;
  readonly email: Personal;
  readonly emailVerified: boolean;
  /** The name on the Google account, from the `profile` scope (decision 0101); null if none. */
  readonly name: Personal | null;
}

export interface GoogleProvider {
  readonly kind: 'google' | 'stand-in';
  /** The address the browser is sent to, with the request's own state, nonce and PKCE challenge. */
  readonly authorizeUrl: (given: {
    readonly state: string;
    readonly nonce: string;
    readonly challenge: string;
  }) => string;
  /** Trades the code for the ID token and checks it: signature, issuer, audience, expiry, nonce. */
  readonly exchange: (given: {
    readonly code: string;
    readonly verifier: string;
    readonly nonce: string;
  }) => Promise<GoogleClaims>;
}

const AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = 'https://oauth2.googleapis.com/token';
const KEYS = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

/** The path on the buyer site that Google sends the browser back to. */
export const CALLBACK_PATH = '/api/buyer/auth/google/callback';
/** The development stand-in's page, served by the buyer BFF. */
export const STAND_IN_PATH = '/api/buyer/auth/google/stand-in';
const STAND_IN_CODE = /^stand-in\.([A-Za-z0-9_-]{1,400})(?:\.([A-Za-z0-9_-]{1,400}))?$/;
/** DM-01's `full_name` class holds 256 bytes at most. */
const NAME_BYTES = 256;

/** A name worth keeping: words, within the vault class's size; anything else is no name. */
export function nameOf(given: unknown): Personal | null {
  if (typeof given !== 'string') return null;
  const name = given.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name === '' || Buffer.byteLength(name, 'utf8') > NAME_BYTES) return null;
  return Personal.of(name);
}

/**
 * Google itself, as an OpenID Connect client with PKCE (RFC 7636). `openid email profile` is asked
 * for: the address is the account, and the name is shown back to the buyer on their own pages
 * (decision 0101). The picture and the locale that `profile` also gives are not kept.
 */
export function googleProvider(given: {
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly fetch?: typeof fetch;
  readonly keys?: JWTVerifyGetKey;
}): GoogleProvider {
  const send = given.fetch ?? fetch;
  const keys = given.keys ?? createRemoteJWKSet(new URL(KEYS));
  return {
    kind: 'google',
    authorizeUrl({ state, nonce, challenge }) {
      const url = new URL(AUTHORIZE);
      url.search = new URLSearchParams({
        client_id: given.clientId,
        redirect_uri: given.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      }).toString();
      return url.toString();
    },
    async exchange({ code, verifier, nonce }) {
      const response = await send(TOKEN, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: given.clientId,
          client_secret: given.clientSecret,
          redirect_uri: given.redirectUri,
          grant_type: 'authorization_code',
          code_verifier: verifier,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      // A refused code is the person's to retry; anything else is Google's or ours.
      if (response.status === 400 || response.status === 401) {
        throw new IdentityError('AUTH.GOOGLE_REFUSED');
      }
      if (!response.ok) throw new IdentityError('AUTH.GOOGLE_UNAVAILABLE');
      const body: unknown = await response.json();
      const idToken =
        typeof body === 'object' && body !== null && 'id_token' in body ? body.id_token : null;
      if (typeof idToken !== 'string') throw new IdentityError('AUTH.GOOGLE_REFUSED');
      let payload;
      try {
        ({ payload } = await jwtVerify(idToken, keys, {
          issuer: ISSUERS,
          audience: given.clientId,
          algorithms: ['RS256'],
        }));
      } catch {
        throw new IdentityError('AUTH.GOOGLE_REFUSED');
      }
      const { sub, email } = payload;
      if (payload['nonce'] !== nonce || typeof sub !== 'string' || typeof email !== 'string') {
        throw new IdentityError('AUTH.GOOGLE_REFUSED');
      }
      return {
        subject: sub,
        email: Personal.of(email),
        emailVerified: payload['email_verified'] === true,
        name: nameOf(payload['name']),
      };
    },
  };
}

/**
 * Where no Google client is configured, in development and tests only: a page of the buyer BFF's
 * asks for an address and vouches for it. Every account it makes is synthetic, like every account
 * outside production (decision 0019).
 */
export function standInProvider(siteOrigin: string): GoogleProvider {
  return {
    kind: 'stand-in',
    authorizeUrl({ state }) {
      const url = new URL(STAND_IN_PATH, siteOrigin);
      url.search = new URLSearchParams({ state }).toString();
      return url.toString();
    },
    exchange({ code }) {
      const found = STAND_IN_CODE.exec(code);
      const encoded = found?.[1];
      if (encoded === undefined) return Promise.reject(new IdentityError('AUTH.GOOGLE_REFUSED'));
      const email = Buffer.from(encoded, 'base64url').toString('utf8').trim().toLowerCase();
      const named = found?.[2];
      return Promise.resolve({
        subject:
          'stand-in-' + createHash('sha256').update(email, 'utf8').digest('hex').slice(0, 40),
        email: Personal.of(email),
        emailVerified: true,
        name: named === undefined ? null : nameOf(Buffer.from(named, 'base64url').toString('utf8')),
      });
    },
  };
}

/** The stand-in's code: the address, and the name typed on its page if any. */
export function standInCode(email: Personal, name?: Personal | null): string {
  const encode = (value: Personal): string =>
    Buffer.from(value.reveal(), 'utf8').toString('base64url');
  const typed = name === undefined || name === null ? null : nameOf(name.reveal());
  return 'stand-in.' + encode(email) + (typed === null ? '' : '.' + encode(typed));
}

/**
 * Google when its client is configured; the stand-in in development and tests otherwise; in
 * production without a client, none: buyer sign-in is then refused by name.
 */
export function googleFromEnv(env: Env): GoogleProvider | null {
  const clientId = env['GOOGLE_OAUTH_CLIENT_ID']?.trim();
  const clientSecret = env['GOOGLE_OAUTH_CLIENT_SECRET']?.trim();
  const site = buyerSiteOrigin(env);
  if (clientId) {
    if (!clientSecret) throw new IdentityError('AUTH.GOOGLE_NOT_CONFIGURED', 'no client secret');
    return googleProvider({
      clientId,
      clientSecret,
      redirectUri: new URL(CALLBACK_PATH, site).href,
    });
  }
  return environment(env) === 'production' ? null : standInProvider(site);
}
