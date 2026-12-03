import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { environment } from '@kalakar/contracts';
import { SecretError, type SecretStore } from './store.js';

type Env = Readonly<Record<string, string | undefined>>;
const REFERENCE = /^local:totp\/([0-9a-f-]{36})$/;

/**
 * The development stand-in for AWS Secrets Manager (decision 0023): one encrypted file per secret,
 * in a folder outside the repository. It refuses production by its own check.
 */
export function localSecrets(env: Env): SecretStore {
  if (environment(env) === 'production') throw new SecretError('SECRETS.LOCAL_IN_PRODUCTION');
  const key = Buffer.from(env['IDENTITY_LOCAL_SECRETS_KEY'] ?? '', 'base64');
  if (key.length !== 32) throw new SecretError('SECRETS.LOCAL_KEY');
  const folder = env['IDENTITY_LOCAL_SECRETS_DIR'];
  if (folder === undefined || folder === '') throw new SecretError('SECRETS.LOCAL_DIR');
  const fileOf = (reference: string): string => {
    const id = REFERENCE.exec(reference)?.[1];
    if (id === undefined) throw new SecretError('SECRETS.NOT_LOCAL');
    return path.join(folder, `${id}.totp`);
  };
  return {
    async put(id, secret) {
      const reference = `local:totp/${id}`;
      const file = fileOf(reference);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, nonce);
      cipher.setAAD(Buffer.from(reference));
      const sealed = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
      await mkdir(folder, { recursive: true });
      await writeFile(file, Buffer.concat([nonce, sealed, cipher.getAuthTag()]), { flag: 'wx' });
      return reference;
    },
    async get(reference) {
      try {
        const data = await readFile(fileOf(reference));
        const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
        decipher.setAAD(Buffer.from(reference));
        decipher.setAuthTag(data.subarray(-16));
        const text = Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]);
        return text.toString('utf8');
      } catch (error) {
        throw error instanceof SecretError ? error : new SecretError('SECRETS.UNREADABLE');
      }
    },
    async remove(reference) {
      await rm(fileOf(reference), { force: true });
    },
  };
}
