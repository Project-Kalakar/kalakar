import { createHash, randomBytes } from 'node:crypto';

/** A bearer secret: 32 random bytes. Only its SHA-256 is stored. */
export function newSecretToken(): { readonly token: string; readonly hash: Buffer } {
  const token = randomBytes(32).toString('base64url');
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}
