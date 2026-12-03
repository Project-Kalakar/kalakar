import { createHash, createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto';
import { errors, jwtVerify, SignJWT } from 'jose';

type Env = Readonly<Record<string, string | undefined>>;

/** What an access token says. Permissions are not in it: they are asked live. */
export interface AccessClaims {
  readonly actor: string;
  readonly onBehalfOf: string | null;
  readonly sessionId: string;
  /** The vault token of the browser, which DM-02's session has no column for (request R-0011). */
  readonly userAgentToken: string | null;
}

export interface AccessTokens {
  readonly sign: (claims: AccessClaims, now: Date, lifeMs: number) => Promise<string>;
  /** Null for anything not acceptable, without saying why. */
  readonly verify: (token: string, now: Date) => Promise<AccessClaims | null>;
}

const ISSUER = 'kalakar';
const AUDIENCE = 'kalakar-api';
const ALGORITHM = 'EdDSA';

/** Ed25519. `previous` keeps tokens of the key before this one good until they expire. */
export function accessTokens(privateKey: KeyObject, previous?: KeyObject): AccessTokens {
  if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('JWT key: not Ed25519');
  const publicKey = createPublicKey(privateKey);
  const keys = new Map([[keyId(publicKey), publicKey]]);
  if (previous !== undefined) keys.set(keyId(previous), previous);
  const kid = keyId(publicKey);
  return {
    sign(claims, now, lifeMs) {
      const issued = Math.floor(now.getTime() / 1000);
      return new SignJWT({
        sid: claims.sessionId,
        ...(claims.onBehalfOf === null ? {} : { obo: claims.onBehalfOf }),
        ...(claims.userAgentToken === null ? {} : { uat: claims.userAgentToken }),
      })
        .setProtectedHeader({ alg: ALGORITHM, typ: 'JWT', kid })
        .setSubject(claims.actor)
        .setIssuer(ISSUER)
        .setAudience(AUDIENCE)
        .setIssuedAt(issued)
        .setExpirationTime(issued + Math.floor(lifeMs / 1000))
        .sign(privateKey);
    },
    async verify(token, now) {
      try {
        const { payload } = await jwtVerify(
          token,
          (header) => {
            const key = keys.get(header.kid ?? '');
            if (key === undefined) throw new errors.JWSInvalid('unknown key');
            return key;
          },
          {
            algorithms: [ALGORITHM],
            issuer: ISSUER,
            audience: AUDIENCE,
            typ: 'JWT',
            currentDate: now,
            requiredClaims: ['sub', 'sid', 'iat', 'exp'],
          },
        );
        const { sub, sid, obo, uat } = payload;
        if (typeof sub !== 'string' || typeof sid !== 'string') return null;
        return {
          actor: sub,
          sessionId: sid,
          onBehalfOf: typeof obo === 'string' ? obo : null,
          userAgentToken: typeof uat === 'string' ? uat : null,
        };
      } catch (error) {
        if (error instanceof errors.JOSEError) return null;
        throw error;
      }
    },
  };
}

/** `IDENTITY_JWT_PRIVATE_KEY`: an Ed25519 private key, PKCS #8 DER in base64. */
export function accessTokensFromEnv(env: Env): AccessTokens {
  const text = env['IDENTITY_JWT_PRIVATE_KEY'];
  if (text === undefined || text === '') {
    throw new Error('missing setting: IDENTITY_JWT_PRIVATE_KEY');
  }
  const previous = env['IDENTITY_JWT_PREVIOUS_PUBLIC_KEY'];
  return accessTokens(
    createPrivateKey({ key: Buffer.from(text, 'base64'), format: 'der', type: 'pkcs8' }),
    previous === undefined || previous === ''
      ? undefined
      : createPublicKey({ key: Buffer.from(previous, 'base64'), format: 'der', type: 'spki' }),
  );
}

function keyId(publicKey: KeyObject): string {
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return createHash('sha256').update(der).digest('base64url').slice(0, 16);
}
