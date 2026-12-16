export type IdentityErrorCode =
  /** The one answer to every failed sign-in: what was wrong is in the auth log, not in the reply. */
  | 'AUTH.REFUSED'
  | 'AUTH.SESSION_OVER'
  | 'AUTH.WRONG_CODE'
  | 'AUTH.WEAK_PASSWORD'
  | 'AUTH.LEAKED_PASSWORD'
  | 'AUTH.LEAK_CHECK_UNAVAILABLE'
  | 'AUTH.REUSED_PASSWORD'
  /** Buyer sign-in (decision 0091). */
  | 'AUTH.GOOGLE_NOT_CONFIGURED'
  | 'AUTH.GOOGLE_REFUSED'
  | 'AUTH.GOOGLE_UNAVAILABLE'
  | 'AUTH.GOOGLE_STATE'
  | 'AUTH.EMAIL_NOT_VERIFIED'
  | 'AUTH.NOT_A_BUYER'
  | 'AUTH.GOOGLE_ACCOUNT_DIFFERS'
  | 'AUTH.STAND_IN_ONLY'
  | 'INVITE.BAD_EMAIL'
  | 'INVITE.ALREADY_A_USER'
  | 'INVITE.NOT_USABLE'
  | 'INVITE.ROLE_NOT_INVITABLE'
  | 'ROLE.UNKNOWN'
  | 'ROLE.BEYOND_OWN_AUTHORITY'
  | 'ROLE.ALREADY_HELD'
  | 'ROLE.NOT_HELD'
  | 'ROLE.LAST_SUPER_ADMIN'
  | 'ROLE.MACHINE'
  | 'ROLE.SELF'
  | 'USER.UNKNOWN'
  | 'USER.WRONG_STATE'
  | 'USER.SELF'
  | 'APPROVAL.UNKNOWN'
  | 'APPROVAL.WRONG_STATE'
  | 'APPROVAL.SAME_PERSON'
  | 'APPROVAL.NOT_DUAL_CONTROL'
  | 'APPROVAL.BAD_JUSTIFICATION'
  | 'BOOTSTRAP.ALREADY_DONE'
  | 'CATALOGUE.MIRROR_DIFFERS'
  | 'SEED.MISSING';

/** Names the rule, never a value. */
export class IdentityError extends Error {
  override readonly name = 'IdentityError';
  constructor(
    readonly code: IdentityErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
