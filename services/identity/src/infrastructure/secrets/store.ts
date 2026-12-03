/** Where authenticator secrets live: never in the database (DM-02 §04, decision 0023). */
export interface SecretStore {
  /** Stores a new secret and returns the reference the database keeps. */
  readonly put: (id: string, secret: string) => Promise<string>;
  readonly get: (reference: string) => Promise<string>;
  readonly remove: (reference: string) => Promise<void>;
}

export class SecretError extends Error {
  override readonly name = 'SecretError';
  constructor(readonly code: string) {
    super(code);
  }
}
