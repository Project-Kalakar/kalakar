export type VaultErrorCode =
  /** The service may not issue, or not correct, this class of value. */
  | 'PRIVACY.NO_GRANT'
  /** Two issue grants for one class: which clock it runs on would be anybody's choice. */
  | 'PRIVACY.AMBIGUOUS_GRANT'
  | 'PRIVACY.BAD_VALUE'
  | 'PRIVACY.BAD_PURPOSE'
  | 'PRIVACY.ERASURE_PENDING'
  | 'PRIVACY.ERASED'
  | 'PRIVACY.SYNTHETIC_MISMATCH'
  /** The development keys never protect a real person's data (decision 0019). */
  | 'PRIVACY.REAL_DATA_ON_LOCAL_KEYS'
  | 'PRIVACY.NO_ACTIVE_KEY'
  | 'PRIVACY.UNKNOWN_TOKEN'
  | 'PRIVACY.UNKNOWN_PERSON'
  | 'PRIVACY.UNKNOWN_PURPOSE'
  | 'PRIVACY.WRONG_PERSON_FOR_PURPOSE'
  | 'PRIVACY.NOT_REFUSABLE'
  | 'PRIVACY.NOTICE_NOT_PUBLISHED'
  | 'PRIVACY.NOTHING_TO_WITHDRAW'
  | 'PRIVACY.ALREADY_GRANTED'
  | 'PRIVACY.EVIDENCE_REQUIRED'
  | 'PRIVACY.UNKNOWN_REQUEST'
  | 'PRIVACY.WRONG_STATE'
  | 'PRIVACY.SAME_PERSON'
  | 'PRIVACY.NOT_OWN'
  | 'PRIVACY.SUPPRESSION_UNAVAILABLE'
  | 'PRIVACY.KEYS_BUSY'
  | 'PRIVACY.SEED_MISSING'
  | 'PRIVACY.SEED_DIFFERS'
  | 'PRIVACY.KEYS_OF_ANOTHER_KIND';

/** Names the rule, never a value. */
export class VaultError extends Error {
  override readonly name = 'VaultError';
  constructor(
    readonly code: VaultErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
