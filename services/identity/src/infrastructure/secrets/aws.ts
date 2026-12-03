import {
  CreateSecretCommand,
  DeleteSecretCommand,
  GetSecretValueCommand,
  SecretsManagerClient,
} from '@aws-sdk/client-secrets-manager';
import { SecretError, type SecretStore } from './store.js';

type Env = Readonly<Record<string, string | undefined>>;
export type SecretsSender = Pick<SecretsManagerClient, 'send'>;

/**
 * AWS Secrets Manager. Written and NOT yet run against a real one: that needs the AWS account, and
 * must be done before any real staff account (decision 0023).
 */
export function awsSecrets(client: SecretsSender): SecretStore {
  return {
    async put(id, secret) {
      const { ARN } = await client.send(
        new CreateSecretCommand({
          Name: `kalakar/identity/totp/${id}`,
          SecretString: secret,
          // A retry after a lost answer makes one secret, not two.
          ClientRequestToken: id,
        }),
      );
      if (ARN === undefined) throw new SecretError('SECRETS.BAD_ANSWER');
      return ARN;
    },
    async get(reference) {
      const { SecretString } = await client.send(
        new GetSecretValueCommand({ SecretId: reference }),
      );
      if (SecretString === undefined) throw new SecretError('SECRETS.BAD_ANSWER');
      return SecretString;
    },
    async remove(reference) {
      await client.send(
        new DeleteSecretCommand({ SecretId: reference, ForceDeleteWithoutRecovery: true }),
      );
    },
  };
}

export function awsSecretsFromEnv(env: Env): SecretStore {
  const region = env['IDENTITY_SECRETS_REGION'];
  if (region === undefined || region === '') throw new SecretError('SECRETS.NO_REGION');
  return awsSecrets(new SecretsManagerClient({ region, maxAttempts: 3 }));
}
