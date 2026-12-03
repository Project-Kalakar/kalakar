import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { environment } from '@kalakar/contracts';
import { KeyError, type KeyContext, type KeyProvider } from './provider.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * The development stand-in for AWS KMS (decision 0019): its one master key is in `.env`.
 *
 * It refuses to exist in production by its own check, not by convention: it starts only where
 * `KALAKAR_ENV` is exactly `development` or `test`. Two more checks hold where that setting is
 * wrong: the vault refuses it when a register names a real key, and refuses it any person who is
 * not synthetic, so it can never hold real data nor read it.
 */
export function localKeys(env: Env): KeyProvider {
  if (environment(env) === 'production') throw new KeyError('KEYS.LOCAL_IN_PRODUCTION');
  const master = Buffer.from(env['VAULT_LOCAL_MASTER_KEY'] ?? '', 'base64');
  if (master.length !== 32) throw new KeyError('KEYS.LOCAL_MASTER_KEY');

  const keyFor = (arn: string): Buffer => {
    if (!owns(arn)) throw new KeyError('KEYS.NOT_LOCAL');
    return Buffer.from(hkdfSync('sha256', master, 'kalakar local keys', arn, 32));
  };
  const bound = ({ principalId, retentionClass }: KeyContext): Buffer =>
    Buffer.from(JSON.stringify([principalId, retentionClass]), 'utf8');

  return {
    kind: 'local',
    owns,
    generateDataKey(arn, context) {
      const plaintext = randomBytes(32);
      const nonce = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', keyFor(arn), nonce);
      cipher.setAAD(bound(context));
      const sealed = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      return Promise.resolve({
        plaintext,
        wrapped: Buffer.concat([nonce, sealed, cipher.getAuthTag()]),
      });
    },
    unwrap(arn, wrapped, context) {
      try {
        const decipher = createDecipheriv('aes-256-gcm', keyFor(arn), wrapped.subarray(0, 12));
        decipher.setAAD(bound(context));
        decipher.setAuthTag(wrapped.subarray(-16));
        return Promise.resolve(
          Buffer.concat([decipher.update(wrapped.subarray(12, -16)), decipher.final()]),
        );
      } catch (error) {
        return Promise.reject(error instanceof KeyError ? error : new KeyError('KEYS.UNWRAP'));
      }
    },
    mac: (arn, message) =>
      Promise.resolve(createHmac('sha256', keyFor(arn)).update(message).digest()),
  };
}

const owns = (arn: string): boolean => /^local:(cmk|pepper)\/[a-z0-9_/]+$/.test(arn);
