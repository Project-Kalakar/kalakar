import { awsKeysFromEnv } from './aws.js';
import { localKeys } from './local.js';
import { KeyError, type KeyProvider } from './provider.js';

export { awsKeys, type KmsSender } from './aws.js';
export { localKeys } from './local.js';
export { KeyError, type DataKey, type KeyContext, type KeyProvider } from './provider.js';

type Env = Readonly<Record<string, string | undefined>>;

/** The provider `VAULT_KEYS` names. There is no default: which keys protect people is said aloud. */
export function keysFromEnv(env: Env): KeyProvider {
  const chosen = env['VAULT_KEYS'];
  if (chosen === 'aws-kms') return awsKeysFromEnv(env);
  if (chosen === 'local') return localKeys(env);
  throw new KeyError('KEYS.NOT_CHOSEN');
}

/** The key a register row should name, from the settings (AWS) or by construction (local). */
export function keyName(
  provider: KeyProvider,
  env: Env,
  key:
    { readonly cmk: string; readonly year: number } | { readonly pepper: number | 'suppression' },
): string | undefined {
  if ('cmk' in key) {
    return provider.kind === 'local'
      ? `local:cmk/${key.cmk}/${key.year.toString()}`
      : env[`VAULT_KMS_CMK_${key.cmk.toUpperCase()}_${key.year.toString()}`];
  }
  return provider.kind === 'local'
    ? `local:pepper/${key.pepper.toString()}`
    : env[`VAULT_KMS_PEPPER_${key.pepper.toString().toUpperCase()}`];
}
