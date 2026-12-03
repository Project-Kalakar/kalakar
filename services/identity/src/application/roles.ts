import { writeAudit } from '@kalakar/audit';
import { constraintOf, guardCode, transaction } from '@kalakar/db';
import { RoleRevoked } from '@kalakar/events';
import type { Id } from '@kalakar/ids';
import { writeOutbox } from '@kalakar/outbox';
import { authorise, type AccessContract, type Authority, type Caller } from '@kalakar/permissions';
import { IdentityError } from '../domain/errors.js';
import { beyond } from '../domain/roles.js';
import { actorId, insertAssignment, roleGranted } from './accounts.js';
import { FORM, nowOf, SERVICE, TOPIC, type IdentityDeps } from './deps.js';
import { permissionsOf } from './evaluate.js';
import { toUserId, userRef } from './ids.js';
import { assignmentKey, loadRole, rolePermissions, type RoleRow } from './role-rows.js';

/**
 * Gives a member of staff a role (step-up). Nobody gives what they do not hold. SUPER_ADMIN also
 * needs an approved request: a second person (blueprint §13, decision 0021).
 */
export async function grantRole(
  deps: IdentityDeps,
  access: AccessContract,
  caller: Caller,
  input: { readonly userRef: string; readonly roleName: string; readonly approvalId?: string },
): Promise<void> {
  let authority = await authorise(access, { caller, permission: 'system.role.assign' });
  const { target, role } = await resolve(deps, authority, input);
  const granted = await rolePermissions(deps.pool, role.roleId);
  if (beyond(await permissionsOf(deps, actorId(authority)), granted).length > 0) {
    throw new IdentityError('ROLE.BEYOND_OWN_AUTHORITY');
  }
  if (role.name === 'SUPER_ADMIN') {
    authority = await authorise(access, {
      caller,
      permission: 'system.super_admin.grant',
      ...(input.approvalId === undefined
        ? {}
        : { dualControl: { requestId: input.approvalId, subjectRef: input.userRef } }),
    });
  }
  const before = [...(await permissionsOf(deps, target))];
  const after = [...new Set([...before, ...granted])];
  await transaction(deps.pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    const now = nowOf(deps);
    const { rows: people } = await tx.query<{
      user_kind: string;
      status: string;
      is_synthetic: boolean;
    }>(
      `SELECT user_kind, status, is_synthetic FROM app.user_account
        WHERE user_id = $1 FOR UPDATE`,
      [target],
    );
    const [person] = people;
    if (person === undefined) throw new IdentityError('USER.UNKNOWN');
    if (person.user_kind !== 'staff' || person.status !== 'active') {
      throw new IdentityError('USER.WRONG_STATE', person.status);
    }
    const { rows: held } = await tx.query<{ assignment_id: string; status: string }>(
      `SELECT assignment_id, status FROM app.role_assignment
        WHERE user_id = $1 AND role_id = $2 FOR UPDATE`,
      [target, role.roleId],
    );
    const [existing] = held;
    if (existing?.status === 'active') throw new IdentityError('ROLE.ALREADY_HELD');
    let assignmentId: string;
    if (existing === undefined) {
      assignmentId = await insertAssignment(tx, {
        userId: target,
        role,
        assignedBy: actorId(authority),
        isSynthetic: person.is_synthetic,
        now,
      });
    } else {
      // One row per person and role (`role_assignment_uq`): a role given back is the same row.
      assignmentId = existing.assignment_id;
      await tx.query(
        `UPDATE app.role_assignment
            SET status = 'active', revoked_at = NULL, status_reason_code = NULL,
                assigned_by = $2, assigned_at = $3
          WHERE assignment_id = $1`,
        [assignmentId, actorId(authority), now],
      );
    }
    await roleGranted(tx, authority, {
      userId: target,
      role,
      assignmentId,
      assignedBy: actorId(authority),
      before,
      after,
    });
  });
}

/** Takes a role away. The last SUPER_ADMIN cannot lose it: the database refuses (DM-02 §09). */
export async function revokeRole(
  deps: IdentityDeps,
  authority: Authority,
  input: { readonly userRef: string; readonly roleName: string; readonly reasonCode: string },
): Promise<void> {
  const { target, role } = await resolve(deps, authority, input);
  const granted = await rolePermissions(deps.pool, role.roleId);
  if (beyond(await permissionsOf(deps, actorId(authority)), granted).length > 0) {
    throw new IdentityError('ROLE.BEYOND_OWN_AUTHORITY');
  }
  const before = [...(await permissionsOf(deps, target))];
  try {
    // The floor's counter row serialises two revocations, whatever the level (DM-02 §09, §14).
    await transaction(deps.pool, { isolation: 'READ COMMITTED' }, async (tx) => {
      const now = nowOf(deps);
      await tx.query(`SELECT 1 FROM app.user_account WHERE user_id = $1 FOR UPDATE`, [target]);
      const { rows } = await tx.query<{ assignment_id: string }>(
        `UPDATE app.role_assignment
            SET status = 'revoked', revoked_at = $3, status_reason_code = $4
          WHERE user_id = $1 AND role_id = $2 AND status = 'active'
          RETURNING assignment_id`,
        [target, role.roleId, now, input.reasonCode],
      );
      const [row] = rows;
      if (row === undefined) throw new IdentityError('ROLE.NOT_HELD');
      const { rows: left } = await tx.query<{ permission_key: string }>(
        `SELECT DISTINCT rp.permission_key FROM app.role_assignment a
           JOIN app.role_permission rp USING (role_id)
          WHERE a.user_id = $1 AND a.status = 'active'`,
        [target],
      );
      const after = left.map((p) => p.permission_key);
      await writeOutbox(
        tx,
        FORM,
        TOPIC,
        RoleRevoked.create({
          aggregateId: userRef(target),
          context: authority.context,
          payload: {
            user_id: target,
            role_id: role.roleId,
            role_name: role.name,
            assignment_id: row.assignment_id,
            scopes: [],
            permissions_before: before.toSorted(),
            permissions_after: after.toSorted(),
          },
        }),
      );
      await writeAudit(tx, FORM, {
        ...authority,
        serviceId: SERVICE,
        entityType: 'role_assignment',
        entityId: assignmentKey(target, role.name),
        action: 'revoked',
        change: {
          kind: 'update',
          before: { status: 'active', permission_count: before.length.toString() },
          after: { status: 'revoked', permission_count: after.length.toString() },
        },
      });
    });
  } catch (error) {
    if (
      constraintOf(error) === 'super_admin_floor_never_zero' ||
      guardCode(error) === 'KLK.FLOOR_COUNTER_MISSING'
    ) {
      throw new IdentityError('ROLE.LAST_SUPER_ADMIN');
    }
    throw error;
  }
}

async function resolve(
  deps: IdentityDeps,
  authority: Authority,
  input: { readonly userRef: string; readonly roleName: string },
): Promise<{ target: Id<'user'>; role: RoleRow }> {
  const target = toUserId(input.userRef);
  if (target === null) throw new IdentityError('USER.UNKNOWN');
  // Nobody widens or narrows their own authority.
  if (target === actorId(authority)) throw new IdentityError('ROLE.SELF');
  const role = await loadRole(deps.pool, input.roleName);
  if (role === null) throw new IdentityError('ROLE.UNKNOWN');
  if (role.name.startsWith('SYS_')) throw new IdentityError('ROLE.MACHINE');
  return { target, role };
}
