import { awsSecretsFromEnv } from './aws.js';
import { localSecrets } from './local.js';
import { SecretError, type SecretStore } from './store.js';

export { awsSecrets, type SecretsSender } from './aws.js';
export { localSecrets } from './local.js';
export { SecretError, type SecretStore } from './store.js';

type Env = Readonly<Record<string, string | undefined>>;

/** The store `IDENTITY_SECRETS` names. There is no default. */
export function secretsFromEnv(env: Env): SecretStore {
  const chosen = env['IDENTITY_SECRETS'];
  if (chosen === 'aws') return awsSecretsFromEnv(env);
  if (chosen === 'local') return localSecrets(env);
  throw new SecretError('SECRETS.NOT_CHOSEN');
}
