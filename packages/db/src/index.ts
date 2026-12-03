// DM-00 §22 and plan §B1.9: a pool per service, transactions at a stated isolation level, retry of
// serialization failures and deadlocks only, and locks in key order.
export {
  DbError,
  constraintOf,
  guardCode,
  isRetryable,
  refusedBy,
  sqlState,
  type DbErrorCode,
} from './errors.js';
export { lockInKeyOrder } from './locks.js';
export { createPool, type DatabaseConfig } from './pool.js';
export { databaseSettings, passwordVariable } from './settings.js';
export { transaction, type Isolation, type TransactionOptions, type Tx } from './transaction.js';
export type { Pool } from 'pg';
