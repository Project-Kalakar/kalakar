import type { Tx } from '@kalakar/db';
import { AuditRecorded, type EnvelopeDraft, type EventContext } from '@kalakar/events';
import { newId, toDisplayId } from '@kalakar/ids';
import { writeOutbox, type OutboxForm } from '@kalakar/outbox';
import { checkDiff, type FlatMap } from './diff.js';
import { AuditError } from './errors.js';

export { AuditError, type AuditErrorCode } from './errors.js';

/** How the permission was held: by a role, or by a direct grant. */
export type Granted =
  { readonly via: 'role'; readonly roleId: string } | { readonly via: 'direct_grant' };

/** How the actor was elevated. The ceremony's record is SVC-01's. */
export type Elevation =
  | { readonly kind: 'none' }
  | { readonly kind: 'step_up' | 'break_glass'; readonly elevationId: string }
  | { readonly kind: 'dual_control'; readonly elevationId: string; readonly approvedBy: string };

/** What changed. The kind fixes which sides exist. */
export type Change =
  | { readonly kind: 'create'; readonly after: FlatMap }
  | { readonly kind: 'update'; readonly before: FlatMap; readonly after: FlatMap }
  | { readonly kind: 'delete'; readonly before: FlatMap }
  | { readonly kind: 'command' };

export interface AuditEntry {
  /** `SVC-nn` or `ENG-nn`. */
  readonly serviceId: string;
  readonly entityType: string;
  /** The display ID where one exists, else the type's natural key. */
  readonly entityId: string;
  readonly action: string;
  readonly change: Change;
  readonly permissionUsed: string;
  readonly granted: Granted;
  readonly elevation: Elevation;
  /** SVC-01's session and the vault's tokens; never for a system principal. */
  readonly session?: {
    readonly sessionId: string;
    readonly ipToken: string;
    readonly userAgentToken: string;
  };
  readonly context: EventContext;
  readonly occurredAt?: Date;
}

/**
 * Builds the `AuditRecorded` event for one state change (DM-17 §03): who, under which permission
 * and elevation, on whose behalf, and what changed.
 *
 * It is keyed `audit_` and a UUIDv7 minted at the action, whose millisecond is the event's
 * `occurred_at`: DM-17 refuses a record where the two differ.
 */
export function auditRecorded(entry: AuditEntry): EnvelopeDraft {
  checkPeople(entry);
  const { before, after } = sides(entry.change);
  const occurredAt = entry.occurredAt ?? new Date();
  return AuditRecorded.create({
    aggregateId: toDisplayId('audit', newId('audit', occurredAt)),
    occurredAt,
    context: entry.context,
    payload: {
      service_id: entry.serviceId,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      action: entry.action,
      change_kind: entry.change.kind,
      permission_used: entry.permissionUsed,
      granted_via: entry.granted.via,
      role_id: entry.granted.via === 'role' ? entry.granted.roleId : null,
      session_id: entry.session?.sessionId ?? null,
      elevation: entry.elevation.kind,
      elevation_id: entry.elevation.kind === 'none' ? null : entry.elevation.elevationId,
      approved_by: entry.elevation.kind === 'dual_control' ? entry.elevation.approvedBy : null,
      ip_token: entry.session?.ipToken ?? null,
      user_agent_token: entry.session?.userAgentToken ?? null,
      before,
      after,
    },
  });
}

/** Writes the audit event in the transaction that changes the state (plan §B1.3). */
export async function writeAudit(tx: Tx, form: OutboxForm, entry: AuditEntry): Promise<void> {
  await writeOutbox(tx, form, 'kalakar.platform.audit.v1', auditRecorded(entry));
}

function checkPeople(entry: AuditEntry): void {
  const { actor, onBehalfOf } = entry.context;
  if (onBehalfOf === actor) throw new AuditError('AUDIT.ON_BEHALF_OF_SELF');
  if (entry.elevation.kind === 'dual_control' && entry.elevation.approvedBy === actor) {
    throw new AuditError('AUDIT.APPROVER', 'the second person is the actor');
  }
  if (actor.startsWith('system:')) {
    // DM-00 §20: never elevated, and no session, address or browser.
    if (entry.elevation.kind !== 'none') throw new AuditError('AUDIT.SYSTEM_PRINCIPAL', 'elevated');
    if (entry.session !== undefined) throw new AuditError('AUDIT.SYSTEM_PRINCIPAL', 'session');
  }
}

function sides(change: Change): { before: FlatMap | null; after: FlatMap | null } {
  const before = 'before' in change ? change.before : null;
  const after = 'after' in change ? change.after : null;
  if (before !== null) checkDiff(before);
  if (after !== null) checkDiff(after);
  if (before !== null && after !== null) {
    const names = Object.keys(before).sort();
    if (names.join() !== Object.keys(after).sort().join()) {
      throw new AuditError('AUDIT.DIFF_SHAPE', 'the two sides name different fields');
    }
    if (names.every((name) => before[name] === after[name])) {
      throw new AuditError('AUDIT.DIFF_SHAPE', 'nothing changed');
    }
  }
  return { before, after };
}
