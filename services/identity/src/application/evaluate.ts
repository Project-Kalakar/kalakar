import { writeAudit } from '@kalakar/audit';
import { transaction, type Tx } from '@kalakar/db';
import {
  needsElevation,
  permissionSpec,
  type AccessRequest,
  type ActionScope,
  type Authority,
  type Caller,
  type Decision,
  type Elevation,
  type Granted,
} from '@kalakar/permissions';
import { FORM, nowOf, SERVICE, type IdentityDeps } from './deps.js';
import { toUserId, uuidOrNull } from './ids.js';

/** A live session and the account behind it. */
export interface LiveSession {
  readonly sessionId: string;
  readonly userId: string;
  readonly actor: string;
  readonly ipToken: string | null;
  readonly userAgentToken: string | null;
  readonly elevatedUntil: Date | null;
  /** When the person signed in to this session. */
  readonly startedAt: Date;
  readonly isSynthetic: boolean;
  readonly accountKind: 'staff' | 'buyer' | 'artisan' | 'corporate_contact';
  readonly expiresAt: Date;
}

/**
 * The session and account, checked on every request: revoking a session or suspending an account
 * works on the next call, not when a token expires (DM-02 §02).
 */
export async function liveSession(
  deps: IdentityDeps,
  caller: Pick<Caller, 'actor' | 'onBehalfOf' | 'sessionId' | 'userAgentToken'>,
): Promise<LiveSession | 'over' | 'not_active'> {
  const sessionId = uuidOrNull(caller.sessionId);
  const userId = toUserId(caller.actor);
  if (sessionId === null || userId === null) return 'over';
  const { rows } = await deps.pool.query<{
    status: string;
    absolute_expiry: Date;
    started_at: Date;
    elevated_until: Date | null;
    ip_token: string | null;
    on_behalf_ref: string | null;
    user_status: string;
    user_kind: LiveSession['accountKind'];
    is_system_principal: boolean;
    is_synthetic: boolean;
  }>(
    `SELECT s.status, s.absolute_expiry, s.started_at, s.elevated_until, s.ip_token,
            b.display_id AS on_behalf_ref, u.status AS user_status, u.is_system_principal,
            u.is_synthetic, u.user_kind
       FROM app.session s
       JOIN app.user_account u USING (user_id)
       LEFT JOIN app.user_account b ON b.user_id = s.on_behalf_of
      WHERE s.session_id = $1 AND s.user_id = $2`,
    [sessionId, userId],
  );
  const [row] = rows;
  if (row?.status !== 'active' || row.is_system_principal) return 'over';
  if (row.absolute_expiry <= nowOf(deps)) return 'over';
  if (row.on_behalf_ref !== caller.onBehalfOf) return 'over';
  if (row.user_status !== 'active') return 'not_active';
  return {
    sessionId,
    userId,
    actor: caller.actor,
    ipToken: row.ip_token,
    userAgentToken: caller.userAgentToken ?? null,
    elevatedUntil: row.elevated_until,
    startedAt: row.started_at,
    accountKind: row.user_kind,
    expiresAt: row.absolute_expiry,
    isSynthetic: row.is_synthetic,
  };
}

/** "May this actor do this, to this?" (DM-02 §02), from what the database says now. */
export async function evaluate(deps: IdentityDeps, request: AccessRequest): Promise<Decision> {
  const { caller, permission } = request;
  const session = await liveSession(deps, caller);
  if (session === 'over') return { kind: 'deny', reason: 'ACCESS.SESSION_OVER' };
  if (session === 'not_active') return { kind: 'deny', reason: 'ACCESS.ACCOUNT_NOT_ACTIVE' };

  const spec = permissionSpec(permission);
  // A machine's permission is never a person's, whatever a role says.
  if (spec.machineOnly === true) return { kind: 'deny', reason: 'ACCESS.NOT_HELD' };
  const held = await holding(deps, session.userId, permission, request.scope);
  if (held.kind !== 'held') return held;

  const now = nowOf(deps);
  const elevated = session.elevatedUntil !== null && session.elevatedUntil > now;
  if (needsElevation(request) && !elevated) {
    return { kind: 'step_up_required', factor: 'totp' };
  }
  const ceremony = elevated ? await lastStepUp(deps, session) : null;
  let elevation: Elevation =
    ceremony === null ? { kind: 'none' } : { kind: 'step_up', elevationId: ceremony.id };

  const authority = (given: Elevation): Authority => ({
    context: {
      actor: session.actor,
      ...(caller.onBehalfOf === null ? {} : { onBehalfOf: caller.onBehalfOf }),
      correlationId: caller.correlationId,
      isSynthetic: session.isSynthetic,
    },
    permissionUsed: permission,
    granted: held.granted,
    elevation: given,
    ...(ceremony === null ? {} : { elevatedAt: ceremony.at }),
    signedInAt: session.startedAt,
    session: {
      sessionId: session.sessionId,
      ipToken: session.ipToken,
      userAgentToken: session.userAgentToken,
    },
  });

  if (spec.sensitivity === 'dual_control') {
    const { dualControl } = request;
    if (dualControl === undefined) return { kind: 'approval_required', permission };
    if (dualControl !== 'own_row') {
      const approval = await useApproval(deps, {
        ...dualControl,
        permission,
        userId: session.userId,
        authority: authority(elevation),
        now,
      });
      if (approval === null) return { kind: 'deny', reason: 'ACCESS.NO_APPROVAL' };
      elevation = {
        kind: 'dual_control',
        elevationId: dualControl.requestId,
        approvedBy: approval.display_id,
        ...(permission === 'notification.template.approve'
          ? { approvedAt: approval.decided_at }
          : {}),
      };
    }
  } else if (spec.sensitivity === 'standard' && request.stepUp !== true) {
    // An ordinary action of an elevated session is not an elevated action.
    elevation = { kind: 'none' };
  }
  return { kind: 'permit', authority: authority(elevation) };
}

type Holding =
  | { readonly kind: 'held'; readonly granted: Granted }
  | Extract<Decision, { kind: 'deny' | 'out_of_scope' }>;

interface GrantRow extends Record<string, unknown> {
  role_id: string | null;
  assignment_id: string | null;
  scope_kind: 'cluster' | 'craft' | 'value_ceiling' | null;
  cluster_ref: string | null;
  craft_ref: string | null;
  value_ceiling_minor: bigint | null;
}

async function holding(
  deps: IdentityDeps,
  userId: string,
  permission: string,
  scope: ActionScope | undefined,
): Promise<Holding> {
  const { rows } = await deps.pool.query<GrantRow>(
    `SELECT a.role_id, a.assignment_id, s.scope_kind, s.cluster_ref, s.craft_ref,
            s.value_ceiling_minor
       FROM app.role_assignment a
       JOIN app.role r USING (role_id)
       JOIN app.role_permission rp USING (role_id)
       JOIN app.permission p USING (permission_key)
       LEFT JOIN app.assignment_scope s USING (assignment_id)
      WHERE a.user_id = $1 AND a.status = 'active' AND r.status = 'active'
        AND rp.permission_key = $2 AND p.status = 'active'
     UNION ALL
     SELECT NULL, NULL, NULL, NULL, NULL, NULL
       FROM app.direct_grant g JOIN app.permission p USING (permission_key)
      WHERE g.user_id = $1 AND g.permission_key = $2 AND g.status = 'active'
        AND p.status = 'active' AND (g.expires_at IS NULL OR g.expires_at > $3)
      ORDER BY 1 NULLS LAST, 2`,
    [userId, permission, nowOf(deps)],
  );
  if (rows.length === 0) return { kind: 'deny', reason: 'ACCESS.NOT_HELD' };
  const byGrant = new Map<string, GrantRow[]>();
  for (const row of rows) {
    const key = row.assignment_id ?? 'direct';
    byGrant.set(key, [...(byGrant.get(key) ?? []), row]);
  }
  let outside: 'cluster' | 'craft' | 'value_ceiling' | null = null;
  for (const group of byGrant.values()) {
    // Scopes on one assignment all hold at once; another assignment is another chance.
    const failed = group.find((row) => !withinScope(row, scope));
    if (failed === undefined) {
      const roleId = group[0]?.role_id ?? null;
      return {
        kind: 'held',
        granted: roleId === null ? { via: 'direct_grant' } : { via: 'role', roleId },
      };
    }
    outside ??= failed.scope_kind;
  }
  return { kind: 'out_of_scope', scope: outside ?? 'cluster' };
}

/** A scoped grant covers an action only when the action says it is inside. */
function withinScope(row: GrantRow, scope: ActionScope | undefined): boolean {
  switch (row.scope_kind) {
    case null:
      return true;
    case 'cluster':
      return scope?.cluster !== undefined && scope.cluster === row.cluster_ref;
    case 'craft':
      return scope?.craft !== undefined && scope.craft === row.craft_ref;
    case 'value_ceiling':
      return (
        scope?.valueMinor !== undefined &&
        row.value_ceiling_minor !== null &&
        scope.valueMinor <= row.value_ceiling_minor
      );
  }
}

/** The ceremony an elevation rests on: its row in the auth log is the record audit cites. */
async function lastStepUp(
  deps: IdentityDeps,
  session: LiveSession,
): Promise<{ readonly id: string; readonly at: Date } | null> {
  const { rows } = await deps.pool.query<{ auth_event_id: string; recorded_at: Date }>(
    `SELECT auth_event_id, recorded_at FROM app.auth_event
      WHERE user_id = $1 AND session_id = $2 AND event_type = 'step_up' AND outcome = 'success'
      ORDER BY auth_event_id DESC LIMIT 1`,
    [session.userId, session.sessionId],
  );
  const [row] = rows;
  return row === undefined ? null : { id: row.auth_event_id, at: row.recorded_at };
}

/**
 * Uses up an approved request: for this person, this permission and this subject, once. It is spent
 * when the permit is given, so one approval can never carry two actions.
 */
async function useApproval(
  deps: IdentityDeps,
  given: {
    readonly requestId: string;
    readonly subjectRef: string;
    readonly permission: string;
    readonly userId: string;
    readonly authority: Authority;
    readonly now: Date;
  },
): Promise<{ display_id: string; decided_at: Date } | null> {
  const requestId = uuidOrNull(given.requestId);
  if (requestId === null) return null;
  return transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const { rows } = await tx.query<{ display_id: string; decided_at: Date }>(
      `UPDATE app.dual_control_request q SET state_reason_code = 'ACCESS.USED'
         FROM app.user_account u
        WHERE q.dc_request_id = $1 AND q.permission_key = $2 AND q.subject_ref = $3
          AND q.requested_by = $4 AND q.state = 'approved' AND q.state_reason_code IS NULL
          AND q.expires_at > $5 AND u.user_id = q.approved_by AND u.status = 'active'
        RETURNING u.display_id, q.decided_at`,
      [requestId, given.permission, given.subjectRef, given.userId, given.now],
    );
    const approver = rows[0];
    if (approver === undefined) return null;
    await writeAudit(tx, FORM, {
      ...given.authority,
      serviceId: SERVICE,
      entityType: 'dual_control_request',
      entityId: requestId,
      action: 'used',
      change: {
        kind: 'update',
        before: { state_reason_code: null },
        after: { state_reason_code: 'ACCESS.USED' },
      },
    });
    return approver;
  });
}

/** Every permission a person holds without a scope: what they may pass on is judged by it. */
export async function permissionsOf(
  deps: Pick<IdentityDeps, 'pool'> | { pool: Tx },
  userId: string,
): Promise<Set<string>> {
  const { rows } = await (deps.pool as Tx).query<{ permission_key: string }>(
    `SELECT rp.permission_key
       FROM app.role_assignment a
       JOIN app.role r USING (role_id)
       JOIN app.role_permission rp USING (role_id)
       JOIN app.permission p USING (permission_key)
      WHERE a.user_id = $1 AND a.status = 'active' AND r.status = 'active'
        AND p.status = 'active'
        AND NOT EXISTS (SELECT 1 FROM app.assignment_scope s
                         WHERE s.assignment_id = a.assignment_id)
     UNION
     SELECT g.permission_key FROM app.direct_grant g JOIN app.permission p USING (permission_key)
      WHERE g.user_id = $1 AND g.status = 'active' AND p.status = 'active'
        AND (g.expires_at IS NULL OR g.expires_at > clock_timestamp())`,
    [userId],
  );
  return new Set(rows.map((row) => row.permission_key));
}
