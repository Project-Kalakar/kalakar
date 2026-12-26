import type { EventContext } from '@kalakar/events';
import type { Permission } from './catalogue.js';

/** How the permission was held: by a role, or by a direct grant. */
export type Granted =
  { readonly via: 'role'; readonly roleId: string } | { readonly via: 'direct_grant' };

/** How the actor was elevated. The ceremony's record is SVC-01's. */
export type Elevation =
  | { readonly kind: 'none' }
  | { readonly kind: 'step_up' | 'break_glass'; readonly elevationId: string }
  | {
      readonly kind: 'dual_control';
      readonly elevationId: string;
      readonly approvedBy: string;
      /** Identity decision time for a rendered template review. */
      readonly approvedAt?: Date;
    };

/** The session a person acted in, and the vault tokens of where from. Never a system principal's. */
export interface ActingSession {
  readonly sessionId: string;
  readonly ipToken: string | null;
  readonly userAgentToken: string | null;
}

/**
 * Under what authority something is done: who, for whom, by which permission, held how, elevated
 * how. SVC-01 gives it with a permit; it goes whole into the audit record, so what is audited is
 * what was checked (DM-17 §03).
 */
export interface Authority {
  readonly context: EventContext;
  readonly permissionUsed: Permission;
  readonly granted: Granted;
  readonly elevation: Elevation;
  /** When the actor re-authenticated. The vault's log of a read must show it (DM-01 §10). */
  readonly elevatedAt?: Date;
  /**
   * When the person signed in to the session they act in. A buyer's read of their own value is
   * logged with it (DM-01 revision 1.3, decision 0101). Never a system principal's.
   */
  readonly signedInAt?: Date;
  readonly session?: ActingSession;
}
