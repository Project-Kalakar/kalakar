export type AuditErrorCode =
  | 'AUDIT.APPROVER'
  | 'AUDIT.SYSTEM_PRINCIPAL'
  | 'AUDIT.ON_BEHALF_OF_SELF'
  | 'AUDIT.DIFF_SHAPE'
  | 'AUDIT.DIFF_PERSONAL_DATA'
  | 'AUDIT.DIFF_VALUE';

/** Names the rule and the field, never a value. */
export class AuditError extends Error {
  override readonly name = 'AuditError';
  constructor(
    readonly code: AuditErrorCode,
    detail?: string,
  ) {
    super(detail === undefined ? code : `${code}: ${detail}`);
  }
}
