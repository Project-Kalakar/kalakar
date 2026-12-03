import {
  DecryptCommand,
  GenerateDataKeyCommand,
  GenerateMacCommand,
  KMSClient,
} from '@aws-sdk/client-kms';
import { KeyError, type KeyContext, type KeyProvider } from './provider.js';

type Env = Readonly<Record<string, string | undefined>>;
export type KmsSender = Pick<KMSClient, 'send'>;

/**
 * AWS KMS (plan §B2). Written with the vault, and NOT yet run against a real KMS: that needs the AWS
 * account, and must be done before any real personal data is stored (decision 0019, task 1.05).
 *
 * A wrapped key is bound to its person and retention class by the encryption context, which KMS
 * authenticates and writes to CloudTrail. It holds two IDs, no personal data.
 */
export function awsKeys(client: KmsSender): KeyProvider {
  return {
    kind: 'aws-kms',
    owns: (arn) => /^arn:aws:kms:[a-z0-9-]+:[0-9]{12}:key\/[A-Za-z0-9-]+$/.test(arn),
    async generateDataKey(arn, context) {
      const { Plaintext, CiphertextBlob } = await client.send(
        new GenerateDataKeyCommand({
          KeyId: arn,
          KeySpec: 'AES_256',
          EncryptionContext: encryptionContext(context),
        }),
      );
      if (Plaintext?.length !== 32 || CiphertextBlob === undefined) {
        throw new KeyError('KEYS.BAD_ANSWER');
      }
      return { plaintext: Buffer.from(Plaintext), wrapped: Buffer.from(CiphertextBlob) };
    },
    async unwrap(arn, wrapped, context) {
      const { Plaintext } = await client.send(
        new DecryptCommand({
          KeyId: arn,
          CiphertextBlob: wrapped,
          EncryptionContext: encryptionContext(context),
        }),
      );
      if (Plaintext?.length !== 32) throw new KeyError('KEYS.BAD_ANSWER');
      return Buffer.from(Plaintext);
    },
    async mac(arn, message) {
      const { Mac } = await client.send(
        new GenerateMacCommand({ KeyId: arn, MacAlgorithm: 'HMAC_SHA_256', Message: message }),
      );
      if (Mac?.length !== 32) throw new KeyError('KEYS.BAD_ANSWER');
      return Buffer.from(Mac);
    },
  };
}

export function awsKeysFromEnv(env: Env): KeyProvider {
  const region = env['VAULT_KMS_REGION'];
  if (region === undefined || region === '') throw new KeyError('KEYS.NO_REGION');
  return awsKeys(new KMSClient({ region, maxAttempts: 3 }));
}

const encryptionContext = (context: KeyContext): Record<string, string> => ({
  principal_id: context.principalId,
  retention_class: context.retentionClass,
});
