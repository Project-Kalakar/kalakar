/** What a wrapped key is bound to: unwrapping with any other context fails. */
export interface KeyContext {
  readonly principalId: string;
  readonly retentionClass: string;
}

export interface DataKey {
  /** 32 bytes, in this process's memory only. The caller fills it with zeros after use. */
  readonly plaintext: Buffer;
  readonly wrapped: Buffer;
}

/**
 * The key store (decision 0019): AWS KMS, or the development stand-in. Master keys and peppers never
 * leave it. Every call may be a network call, so none is made inside a database transaction
 * (plan §B10).
 */
export interface KeyProvider {
  readonly kind: 'aws-kms' | 'local';
  /** Whether a key named in the registers is this provider's. */
  readonly owns: (arn: string) => boolean;
  readonly generateDataKey: (arn: string, context: KeyContext) => Promise<DataKey>;
  readonly unwrap: (arn: string, wrapped: Buffer, context: KeyContext) => Promise<Buffer>;
  /** HMAC-SHA-256 under a pepper: 32 bytes. */
  readonly mac: (arn: string, message: Buffer) => Promise<Buffer>;
}

export class KeyError extends Error {
  override readonly name = 'KeyError';
  constructor(readonly code: string) {
    super(code);
  }
}
