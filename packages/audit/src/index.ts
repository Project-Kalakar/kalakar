// DM-17 §03 and §06: the audit event every state change writes, in its own transaction.
export {
  AuditError,
  auditRecorded,
  writeAudit,
  type AuditEntry,
  type AuditErrorCode,
  type Change,
  type Elevation,
  type Granted,
} from './audit.js';
export { changedFields, flatten, type FlatMap } from './diff.js';
