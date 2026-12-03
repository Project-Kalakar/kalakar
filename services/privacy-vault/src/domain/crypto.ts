import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { canonicalRecord } from '@kalakar/events';

/** One encrypted version of one token (DM-01 §05): AES-256-GCM under the person's key. */
export interface Sealed {
  readonly ciphertext: Buffer;
  readonly nonce: Buffer;
  readonly authTag: Buffer;
}

/** Which row a ciphertext belongs to. It is authenticated, so one cannot be moved to another row. */
export interface SealedAs {
  readonly token: string;
  readonly version: number;
  readonly principalId: string;
  readonly tokenClass: string;
  readonly retentionClass: string;
}

const boundTo = (as: SealedAs): Buffer =>
  canonicalRecord([as.token, as.version, as.principalId, as.tokenClass, as.retentionClass]);

export function seal(key: Buffer, plaintext: string, as: SealedAs): Sealed {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: 16 });
  cipher.setAAD(boundTo(as));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext, nonce, authTag: cipher.getAuthTag() };
}

/** Throws if the key, the row or the bytes are not what was sealed. */
export function open(key: Buffer, sealed: Sealed, as: SealedAs): string {
  const decipher = createDecipheriv('aes-256-gcm', key, sealed.nonce, { authTagLength: 16 });
  decipher.setAAD(boundTo(as));
  decipher.setAuthTag(sealed.authTag);
  return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString('utf8');
}

export function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8');
  const y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * The pseudonym of a person for one purpose (DM-01 §06, DM-00 §14): HMAC-SHA-256 under their key of
 * the pseudonymous class, over the purpose code in UTF-8, one zero byte and the principal's sixteen
 * UUID bytes, cut to sixteen. Without the key two purposes' values share nothing.
 */
export function pid(key: Buffer, purpose: string, principalId: string): Buffer {
  return createHmac('sha256', key)
    .update(
      Buffer.concat([
        Buffer.from(purpose, 'utf8'),
        Buffer.from([0]),
        Buffer.from(principalId.replaceAll('-', ''), 'hex'),
      ]),
    )
    .digest()
    .subarray(0, 16);
}
