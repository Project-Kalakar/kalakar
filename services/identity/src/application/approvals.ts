import { writeAudit } from '@kalakar/audit';
import type { ApprovalRequest, OwnApprovalRequest } from '@kalakar/contracts';
import { transaction } from '@kalakar/db';
import { newUuidV7 } from '@kalakar/ids';
import {
  authorise,
  permissionSpec,
  type AccessContract,
  type Caller,
  type Permission,
} from '@kalakar/permissions';
import { redactText } from '@kalakar/privacy';
import { IdentityError } from '../domain/errors.js';
import { APPROVAL_MS } from '../domain/limits.js';
import { actorId } from './accounts.js';
import { FORM, nowOf, SERVICE, type IdentityDeps } from './deps.js';
import { liveSession, permissionsOf } from './evaluate.js';
import { uuidOrNull } from './ids.js';

/**
 * Asks for a second person (DM-02 §11). The asker must hold the permission and have stepped up: an
 * approval is the second signature, never the first.
 */
export async function requestApproval(
  deps: IdentityDeps,
  access: AccessContract,
  caller: Caller,
  input: {
    readonly permission: Permission;
    readonly subjectRef: string;
    readonly justification: string;
  },
): Promise<{ readonly requestId: string; readonly expiresAt: Date }> {
  if (permissionSpec(input.permission).sensitivity !== 'dual_control') {
    throw new IdentityError('APPROVAL.NOT_DUAL_CONTROL');
  }
  const { justification } = input;
  // It is kept for good, so it may not hold a personal value itself.
  if (
    justification.trim().length < 10 ||
    justification.length > 500 ||
    redactText(justification) !== justification
  ) {
    throw new IdentityError('APPROVAL.BAD_JUSTIFICATION');
  }
  if (input.permission === 'system.super_admin.grant') {
    // FOUNDER may provide the second signature but may not request this grant (decision 0021).
    await authorise(access, { caller, permission: 'system.role.assign' });
  }
  const authority = await authorise(access, {
    caller,
    permission: input.permission,
    dualControl: 'own_row',
  });
  const now = nowOf(deps);
  const requestId = newUuidV7(now);
  const expiresAt = new Date(now.getTime() + APPROVAL_MS);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    await tx.query(
      `INSERT INTO app.dual_control_request
         (dc_request_id, permission_key, sensitivity, subject_ref, requested_by, justification,
          requested_at, expires_at)
       VALUES ($1, $2, 'dual_control', $3, $4, $5, $6, $7)`,
      [
        requestId,
        input.permission,
        input.subjectRef,
        actorId(authority),
        justification,
        now,
        expiresAt,
      ],
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'dual_control_request',
      entityId: requestId,
      action: 'requested',
      change: {
        kind: 'create',
        after: {
          permission_key: input.permission,
          subject_id: input.subjectRef,
          state: 'pending',
        },
      },
    });
  });
  return { requestId, expiresAt };
}

/** What waits for this person: what they may approve and did not ask for themselves. */
export async function pendingApprovals(
  deps: IdentityDeps,
  caller: Caller,
): Promise<readonly ApprovalRequest[]> {
  const session = await liveSession(deps, caller);
  if (session === 'over' || session === 'not_active') {
    throw new IdentityError('AUTH.SESSION_OVER');
  }
  const held = await permissionsOf(deps, session.userId);
  const { rows } = await deps.pool.query<{
    dc_request_id: string;
    permission_key: Permission;
    subject_ref: string;
    justification: string;
    requested_by: string;
    requested_at: Date;
    expires_at: Date;
  }>(
    `SELECT q.dc_request_id, q.permission_key, q.subject_ref, q.justification,
            u.display_id AS requested_by, q.requested_at, q.expires_at
       FROM app.dual_control_request q JOIN app.user_account u ON u.user_id = q.requested_by
      WHERE q.state = 'pending' AND q.requested_by <> $1 AND q.expires_at > $2
      ORDER BY q.requested_at, q.dc_request_id`,
    [session.userId, nowOf(deps)],
  );
  return rows
    .filter((row) => held.has(row.permission_key))
    .map((row) => ({
      requestId: row.dc_request_id,
      permission: row.permission_key,
      subjectRef: row.subject_ref,
      justification: row.justification,
      requestedBy: row.requested_by,
      requestedAt: row.requested_at,
      expiresAt: row.expires_at,
    }));
}

export async function ownApprovals(
  deps: IdentityDeps,
  caller: Caller,
): Promise<readonly OwnApprovalRequest[]> {
  const session = await liveSession(deps, caller);
  if (session === 'over' || session === 'not_active') throw new IdentityError('AUTH.SESSION_OVER');
  const { rows } = await deps.pool.query<{
    dc_request_id: string;
    permission_key: Permission;
    subject_ref: string;
    justification: string;
    requested_at: Date;
    expires_at: Date;
    state: OwnApprovalRequest['state'];
  }>(
    `SELECT dc_request_id, permission_key, subject_ref, justification, requested_at, expires_at,
            CASE WHEN state = 'approved' AND state_reason_code = 'ACCESS.USED' THEN 'used'
                 WHEN state IN ('pending', 'approved') AND expires_at <= $2 THEN 'expired'
                 ELSE state END AS state
       FROM app.dual_control_request WHERE requested_by = $1
       ORDER BY requested_at DESC, dc_request_id DESC`,
    [session.userId, nowOf(deps)],
  );
  return rows.map((row) => ({
    requestId: row.dc_request_id,
    permission: row.permission_key,
    subjectRef: row.subject_ref,
    justification: row.justification,
    requestedBy: session.actor,
    requestedAt: row.requested_at,
    expiresAt: row.expires_at,
    state: row.state,
  }));
}

/**
 * The second person's decision, who re-authenticates to give it. Never the first person's: refused
 * here, and again by the table (`dual_control_request_approver_differs`).
 */
export async function decideApproval(
  deps: IdentityDeps,
  access: AccessContract,
  caller: Caller,
  input: {
    readonly requestId: string;
    readonly decision: 'approved' | 'rejected';
    readonly reviewedTemplate?: string;
    readonly reasonCode?: string;
  },
): Promise<void> {
  const requestId = uuidOrNull(input.requestId);
  const { rows: found } = await deps.pool.query<{ permission_key: Permission }>(
    `SELECT permission_key FROM app.dual_control_request WHERE dc_request_id = $1`,
    [requestId],
  );
  const permission = found[0]?.permission_key;
  if (requestId === null || permission === undefined) throw new IdentityError('APPROVAL.UNKNOWN');
  const authority = await authorise(access, { caller, permission, dualControl: 'own_row' });
  const decider = actorId(authority);
  await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
    const now = nowOf(deps);
    const { rows } = await tx.query<{
      requested_by: string;
      subject_ref: string;
      state: string;
      expires_at: Date;
    }>(
      `SELECT requested_by, subject_ref, state, expires_at FROM app.dual_control_request
        WHERE dc_request_id = $1 FOR UPDATE`,
      [requestId],
    );
    const [row] = rows;
    if (row === undefined) throw new IdentityError('APPROVAL.UNKNOWN');
    if (row.requested_by === decider) throw new IdentityError('APPROVAL.SAME_PERSON');
    // Only SVC-15 can supply the subject after reading back the actor's preview.
    // Other decisions, including rejections, never use a template review.
    if (
      permission === 'notification.template.approve' && input.decision === 'approved'
        ? input.reviewedTemplate !== row.subject_ref
        : input.reviewedTemplate !== undefined
    )
      throw new IdentityError('APPROVAL.WRONG_STATE');
    if (row.state !== 'pending' || row.expires_at <= now) {
      throw new IdentityError('APPROVAL.WRONG_STATE', row.state);
    }
    await tx.query(
      `UPDATE app.dual_control_request
          SET state = $2, approved_by = $3, decided_at = $4, approver_step_up_at = $5,
              state_reason_code = $6
        WHERE dc_request_id = $1`,
      [
        requestId,
        input.decision,
        decider,
        now,
        authority.elevatedAt ?? null,
        // An approval's reason column is kept free: it says when the approval has been used.
        input.decision === 'rejected' ? (input.reasonCode ?? 'APPROVAL.REJECTED') : null,
      ],
    );
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'dual_control_request',
      entityId: requestId,
      action: input.decision,
      change: {
        kind: 'update',
        before: { state: 'pending' },
        after: { state: input.decision },
      },
    });
  });
}
