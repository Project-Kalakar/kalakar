import type { Personal } from './personal.js';

/**
 * What reading a token gives (DM-01 §02, DM-00 §14): exactly three outcomes, and every caller
 * handles all three. The first two that are not a value are normal states with a defined
 * appearance, never an error page and never an empty string.
 */
export type Detokenised =
  | { readonly kind: 'value'; readonly value: Personal }
  /** The key is destroyed: that person is gone, and no permission brings them back. */
  | { readonly kind: 'withheld_erased' }
  /** A fact about the caller: no grant, no permission, or no step-up. */
  | { readonly kind: 'not_permitted'; readonly reason: DenialReason };

export type DenialReason =
  /** The calling service holds no grant to read this class of value. */
  | 'PRIVACY.NO_GRANT'
  /** The person acting does not hold the permission. */
  | 'PRIVACY.NO_PERMISSION'
  /** They hold it, but have not re-authenticated. */
  | 'PRIVACY.NO_STEP_UP'
  /** There is no such token. */
  | 'PRIVACY.UNKNOWN_TOKEN'
  /** A read of one's own value, of a value that is not one's own (decision 0101). */
  | 'PRIVACY.NOT_SUBJECT';
