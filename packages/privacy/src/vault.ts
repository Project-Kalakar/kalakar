import type { Uuid } from '@kalakar/ids';
import type { Authority, Caller } from '@kalakar/permissions';
import type { Detokenised } from './detokenised.js';
import type { Personal } from './personal.js';

/** Whose data it is (DM-01 §03): a person in one of their roles, by their ID in its owner. */
export interface Subject {
  readonly type: 'buyer' | 'artisan' | 'staff' | 'corporate_contact';
  /** The `user_id`, `artisan_id` or contact ID in the owning service. */
  readonly ref: Uuid;
}

/** DM-01 §06's eleven classes. */
export const TOKEN_CLASSES = [
  'full_name',
  'phone',
  'email',
  'postal_address',
  'bank_account',
  'upi_vpa',
  'gstin_individual',
  'ip_address',
  'likeness_ref',
  'user_agent',
  'message_body',
] as const;
export type TokenClass = (typeof TOKEN_CLASSES)[number];

export interface Tokenised {
  /** `tok_…`, the only thing a service stores. */
  readonly token: string;
  /** The search code, null for a class that cannot be searched. Stored in `…_bidx_v1` only. */
  readonly bidx: Buffer | null;
}

export interface TokeniseRequest {
  readonly subject: Subject;
  readonly tokenClass: TokenClass;
  readonly value: Personal;
  /** What the caller is doing it under; a person first seen here is audited under it. */
  readonly authority: Authority;
}

export interface DetokeniseRequest {
  readonly token: string;
  /** Why, in a few words (3 to 120 characters). It is kept in the log: no personal data in it. */
  readonly purpose: string;
  /** The signed-in person. What they may do is asked of SVC-01, never taken on trust. */
  readonly caller: Caller;
}

export interface ConsentState {
  readonly decision: 'granted' | 'withdrawn';
  readonly noticeVersion: number;
  readonly consentSeq: number;
}

/**
 * What SVC-20 answers (DM-01 §02). There is no bulk read, no search by value and no list of
 * people, on purpose: a need for one is a conversation, not a method.
 */
export interface VaultContract {
  readonly tokenise: (service: string, request: TokeniseRequest) => Promise<Tokenised>;
  readonly detokenise: (service: string, request: DetokeniseRequest) => Promise<Detokenised>;
  /**
   * A buyer's read of their own value (DM-01 revision 1.3, decision 0101): the caller must be the
   * buyer the token belongs to, signed in and acting for nobody else. The service needs its grant.
   */
  readonly readOwn: (service: string, request: DetokeniseRequest) => Promise<Detokenised>;
  /**
   * The search code of a contact point, for finding the account that holds it at sign-in. Nothing
   * is stored and nothing is revealed. Identity can check email and phone (0022). Artisan can
   * check phone before accepting an application (0028).
   */
  readonly blindIndex: (
    service: string,
    tokenClass: 'email' | 'phone',
    value: Personal,
  ) => Promise<Buffer>;
  /** The current decision, or null if the person was never asked. Never cache it past a request. */
  readonly consentState: (subject: Subject, purpose: string) => Promise<ConsentState | null>;
  /**
   * The vault's own handle for a person (DM-01's principal), which SVC-15 names its recipients by
   * (decision 0084). Pseudonymous: no value. Null for someone unknown, or whose erasure has begun.
   */
  readonly principalOf: (
    types: readonly Subject['type'][],
    ref: Uuid,
  ) => Promise<{ readonly principalId: Uuid; readonly type: Subject['type'] } | null>;
}

/** One service's own view of the vault: it cannot call as another. */
export interface VaultClient {
  readonly tokenise: (request: TokeniseRequest) => Promise<Tokenised>;
  readonly detokenise: (request: DetokeniseRequest) => Promise<Detokenised>;
  /** The signed-in buyer's own value, for showing it back to them (decision 0101). */
  readonly readOwn: (request: DetokeniseRequest) => Promise<Detokenised>;
  readonly blindIndex: (tokenClass: 'email' | 'phone', value: Personal) => Promise<Buffer>;
  /**
   * Whether the person has granted this purpose now. Not asked, withdrawn, or no answer is no:
   * asked before every use that consent covers (plan §B11).
   */
  readonly hasConsent: (subject: Subject, purpose: string) => Promise<boolean>;
}

/**
 * @param vault resolved at each call, because services start in any order
 */
export function vaultClient(service: string, vault: () => VaultContract): VaultClient {
  if (!/^(SVC|ENG)-[0-9]{2}$/.test(service)) throw new Error(`not a service: ${service}`);
  return {
    tokenise: async (request) => vault().tokenise(service, request),
    detokenise: async (request) => vault().detokenise(service, request),
    readOwn: async (request) => vault().readOwn(service, request),
    blindIndex: async (tokenClass, value) => vault().blindIndex(service, tokenClass, value),
    hasConsent: async (subject, purpose) => {
      const state = await vault().consentState(subject, purpose);
      return state?.decision === 'granted';
    },
  };
}
