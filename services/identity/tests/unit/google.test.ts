import { createHash } from 'node:crypto';
import { describe, expect, it } from '@jest/globals';
import { buyerSiteOrigin } from '@kalakar/contracts';
import { Personal } from '@kalakar/privacy';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from 'jose';
import { safeReturn } from '../../src/application/buyers.js';
import {
  googleFromEnv,
  googleProvider,
  nameOf,
  standInCode,
  standInProvider,
} from '../../src/infrastructure/google.js';

// A key pair of our own plays Google's; every address and ID is invented (plan §B14).
const CLIENT = 'synthetic-client.apps.example';
const REDIRECT = 'http://localhost:3100/api/buyer/auth/google/callback';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const jwk: JWK = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' };
const keys = createLocalJWKSet({ keys: [jwk] });
const other = await generateKeyPair('RS256');

const idToken = (claims: Record<string, unknown>, key = privateKey) => {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: 'https://accounts.google.com',
    aud: CLIENT,
    sub: '109876543210',
    iat: now,
    exp: now + 300,
    email: 'buyer@example.test',
    email_verified: true,
    nonce: 'n'.repeat(43),
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .sign(key);
};

/** Google's token endpoint, played: what it was sent, and what it answers. */
function endpoint(answer: () => Promise<Response>) {
  const sent: URLSearchParams[] = [];
  const fetcher = ((_url: string, init: RequestInit) => {
    sent.push(new URLSearchParams(init.body as string));
    return answer();
  }) as typeof fetch;
  return { sent, fetcher };
}
const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

const provider = (fetcher: typeof fetch) =>
  googleProvider({
    clientId: CLIENT,
    clientSecret: 'synthetic-secret',
    redirectUri: REDIRECT,
    fetch: fetcher,
    keys,
  });
const given = { code: 'code-1', verifier: 'v'.repeat(43), nonce: 'n'.repeat(43) };
const codeOf = (error: unknown) => (error as { code?: string }).code;

describe('Google, as an OpenID Connect client', () => {
  it('asks for openid, email and profile, with PKCE S256 and its own state and nonce', () => {
    const url = new URL(
      provider(endpoint(() => json({})).fetcher).authorizeUrl({
        state: 's1',
        nonce: 'n1',
        challenge: 'c1',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT,
      redirect_uri: REDIRECT,
      response_type: 'code',
      scope: 'openid email profile',
      state: 's1',
      nonce: 'n1',
      code_challenge: 'c1',
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
  });

  it("trades the code with the verifier and the secret, and gives Google's checked claims", async () => {
    const token = await idToken({});
    const { sent, fetcher } = endpoint(() => json({ id_token: token }));
    const claims = await provider(fetcher).exchange(given);
    expect(claims.subject).toBe('109876543210');
    expect(claims.email.reveal()).toBe('buyer@example.test');
    expect(claims.emailVerified).toBe(true);
    expect(claims.name).toBeNull();
    expect(Object.fromEntries(sent[0] ?? [])).toEqual({
      code: 'code-1',
      client_id: CLIENT,
      client_secret: 'synthetic-secret',
      redirect_uri: REDIRECT,
      grant_type: 'authorization_code',
      code_verifier: 'v'.repeat(43),
    });
  });

  it('gives the name on the Google account, tidied, and no name for one that is not words (0101)', async () => {
    const named = await provider(
      endpoint(async () => json({ id_token: await idToken({ name: '  Asha\u0020  Rao ' }) }))
        .fetcher,
    ).exchange(given);
    expect(named.name?.reveal()).toBe('Asha Rao');
    for (const name of ['', '   ', 42, null, 'x'.repeat(257)]) {
      const claims = await provider(
        endpoint(async () => json({ id_token: await idToken({ name }) })).fetcher,
      ).exchange(given);
      expect(claims.name).toBeNull();
    }
  });

  it('keeps a name of 256 bytes and refuses 257, in composed form', () => {
    expect(nameOf('é'.repeat(128))?.reveal()).toBe('é'.repeat(128));
    expect(nameOf('é'.repeat(128) + 'a')).toBeNull();
    // A decomposed é is two code points but one composed character of two bytes.
    expect(nameOf('e\u0301'.repeat(128))?.reveal()).toBe('é'.repeat(128));
    expect(nameOf('Ravi\tKumar\n')?.reveal()).toBe('Ravi Kumar');
  });

  it('says when Google has not verified the address', async () => {
    const token = await idToken({ email_verified: false });
    const claims = await provider(endpoint(() => json({ id_token: token })).fetcher).exchange(
      given,
    );
    expect(claims.emailVerified).toBe(false);
  });

  it.each([
    ['another nonce', { nonce: 'x'.repeat(43) }, undefined],
    ['no address', { email: undefined }, undefined],
    ['a token for another client', { aud: 'another-client' }, undefined],
    ['a token from another issuer', { iss: 'https://accounts.example.test' }, undefined],
    ['an expired token', { exp: Math.floor(Date.now() / 1000) - 600 }, undefined],
    ['a token signed by someone else', {}, other.privateKey],
  ])('refuses %s', async (_name, claims, key) => {
    const token = await idToken(claims, key);
    const error = await provider(endpoint(() => json({ id_token: token })).fetcher)
      .exchange(given)
      .catch((e: unknown) => e);
    expect(codeOf(error)).toBe('AUTH.GOOGLE_REFUSED');
  });

  it('takes an address with no verified flag as not verified (AC29)', async () => {
    const token = await idToken({ email_verified: undefined });
    const claims = await provider(endpoint(() => json({ id_token: token })).fetcher).exchange(
      given,
    );
    expect(claims.emailVerified).toBe(false);
  });

  it('calls a 401 from the token endpoint a refusal, not an outage (AC30)', async () => {
    const error = await provider(endpoint(() => json({ error: 'invalid_client' }, 401)).fetcher)
      .exchange(given)
      .catch((e: unknown) => e);
    expect(codeOf(error)).toBe('AUTH.GOOGLE_REFUSED');
  });

  it('refuses a code Google refused, and calls anything else unavailable', async () => {
    const refused = await provider(endpoint(() => json({ error: 'invalid_grant' }, 400)).fetcher)
      .exchange(given)
      .catch((e: unknown) => e);
    expect(codeOf(refused)).toBe('AUTH.GOOGLE_REFUSED');
    const down = await provider(endpoint(() => json({}, 503)).fetcher)
      .exchange(given)
      .catch((e: unknown) => e);
    expect(codeOf(down)).toBe('AUTH.GOOGLE_UNAVAILABLE');
    const empty = await provider(endpoint(() => json({ access_token: 'a' })).fetcher)
      .exchange(given)
      .catch((e: unknown) => e);
    expect(codeOf(empty)).toBe('AUTH.GOOGLE_REFUSED');
  });
});

describe('the stand-in and the settings', () => {
  it("vouches for the address its page was given, under an ID of that address's own", async () => {
    const standIn = standInProvider('http://localhost:3100');
    expect(standIn.authorizeUrl({ state: 's2', nonce: 'n', challenge: 'c' })).toBe(
      'http://localhost:3100/api/buyer/auth/google/stand-in?state=s2',
    );
    const one = await standIn.exchange({
      ...given,
      code: standInCode(Personal.of('A@Example.test')),
    });
    const two = await standIn.exchange({
      ...given,
      code: standInCode(Personal.of('a@example.test')),
    });
    expect(one.email.reveal()).toBe('a@example.test');
    expect(one.subject).toBe(two.subject);
    expect(one.subject).toBe(
      'stand-in-' + createHash('sha256').update('a@example.test').digest('hex').slice(0, 40),
    );
    await expect(standIn.exchange({ ...given, code: 'code-1' })).rejects.toMatchObject({
      code: 'AUTH.GOOGLE_REFUSED',
    });
    expect(one.name).toBeNull();
  });

  it('carries the name typed on its page, and the same subject as without one', async () => {
    const standIn = standInProvider('http://localhost:3100');
    const named = await standIn.exchange({
      ...given,
      code: standInCode(Personal.of('a@example.test'), Personal.of(' Meera  Shah ')),
    });
    const plain = await standIn.exchange({
      ...given,
      code: standInCode(Personal.of('a@example.test')),
    });
    expect(named.name?.reveal()).toBe('Meera Shah');
    expect(named.email.reveal()).toBe('a@example.test');
    expect(named.subject).toBe(plain.subject);
    expect(standInCode(Personal.of('a@example.test'), Personal.of('   '))).toBe(
      standInCode(Personal.of('a@example.test')),
    );
  });

  it('uses Google when configured, the stand-in outside production, and nothing in production', () => {
    expect(googleFromEnv({ KALAKAR_ENV: 'development' })?.kind).toBe('stand-in');
    expect(googleFromEnv({ KALAKAR_ENV: 'test' })?.kind).toBe('stand-in');
    expect(
      googleFromEnv({ KALAKAR_ENV: 'production', BUYER_SITE_ORIGIN: 'https://shop.example.test' }),
    ).toBeNull();
    expect(
      googleFromEnv({
        KALAKAR_ENV: 'production',
        BUYER_SITE_ORIGIN: 'https://shop.example.test',
        GOOGLE_OAUTH_CLIENT_ID: CLIENT,
        GOOGLE_OAUTH_CLIENT_SECRET: 'synthetic-secret',
      })?.kind,
    ).toBe('google');
    expect(() =>
      googleFromEnv({ KALAKAR_ENV: 'development', GOOGLE_OAUTH_CLIENT_ID: CLIENT }),
    ).toThrow('AUTH.GOOGLE_NOT_CONFIGURED');
  });

  it('needs the site origin in production, and an origin, not a page', () => {
    expect(buyerSiteOrigin({ KALAKAR_ENV: 'development' })).toBe('http://localhost:3100');
    expect(buyerSiteOrigin({ BUYER_SITE_ORIGIN: 'https://shop.example.test/' })).toBe(
      'https://shop.example.test',
    );
    expect(() => buyerSiteOrigin({ KALAKAR_ENV: 'production' })).toThrow('BUYER_SITE_ORIGIN');
    expect(() => buyerSiteOrigin({ BUYER_SITE_ORIGIN: 'https://shop.example.test/a' })).toThrow(
      'not an origin',
    );
  });

  it.each([
    ['/', '/'],
    ['/pieces/a-kangra-painting', '/pieces/a-kangra-painting'],
    ['/search?q=shawl', '/search?q=shawl'],
    ['//evil.example.test', '/'],
    ['/\\evil.example.test', '/'],
    ['https://evil.example.test', '/'],
    ['/a/../b', '/'],
    ['pieces', '/'],
    ['/a b', '/'],
  ])('returns to %s as %s', (path, expected) => {
    expect(safeReturn(path)).toBe(expected);
  });
});
