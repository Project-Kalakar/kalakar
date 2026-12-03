import type { StaffRole } from '@kalakar/contracts';
import type { Pool, Tx } from '@kalakar/db';
import { isPermission } from '@kalakar/permissions';
import { beyond, ROLES } from '../domain/roles.js';
import { userRef } from './ids.js';

export interface RoleRow {
  readonly roleId: string;
  readonly name: string;
  readonly invitable: boolean;
}

type Queryable = Pick<Pool, 'query'> | Tx;

/** An active role by its name. A role nobody seeded is composed by staff, and may be invited to. */
export async function loadRole(db: Queryable, name: string): Promise<RoleRow | null> {
  const { rows } = await (db as Tx).query<{
    role_id: string;
    role_name: string;
    is_system_role: boolean;
  }>(
    `SELECT role_id, role_name, is_system_role FROM app.role
      WHERE role_name = $1 AND status = 'active'`,
    [name],
  );
  const [row] = rows;
  if (row === undefined) return null;
  return {
    roleId: row.role_id,
    name: row.role_name,
    invitable: roleIsInvitable(row.role_name, row.is_system_role),
  };
}

function roleIsInvitable(name: string, isSystemRole: boolean): boolean {
  return (
    ROLES.find((role) => role.name === name)?.invitable ??
    !(isSystemRole || name.startsWith('SYS_'))
  );
}

/** Show active definitions and mark only the roles the caller could confer on staff. */
export async function staffRoles(
  pool: Pool,
  held: ReadonlySet<string>,
): Promise<readonly StaffRole[]> {
  const { rows } = await pool.query<{
    role_name: string;
    description: string;
    is_system_role: boolean;
    permissions: string[];
  }>(`SELECT r.role_name, r.description, r.is_system_role,
          coalesce(array_agg(p.permission_key ORDER BY p.permission_key)
            FILTER (WHERE p.permission_key IS NOT NULL), '{}') AS permissions
       FROM app.role r
       LEFT JOIN app.role_permission rp USING (role_id)
       LEFT JOIN app.permission p ON p.permission_key = rp.permission_key AND p.status = 'active'
      WHERE r.status = 'active'
      GROUP BY r.role_id ORDER BY r.role_name`);
  return rows.map((row) => {
    const invitable = roleIsInvitable(row.role_name, row.is_system_role);
    const withinAuthority = beyond(held, row.permissions).length === 0;
    return {
      name: row.role_name,
      description: row.description,
      permissions: row.permissions.filter(isPermission),
      invitable: withinAuthority && invitable,
      assignable: withinAuthority && (invitable || row.role_name === 'SUPER_ADMIN'),
    };
  });
}

export async function rolePermissions(db: Queryable, roleId: string): Promise<string[]> {
  const { rows } = await (db as Tx).query<{ permission_key: string }>(
    `SELECT permission_key FROM app.role_permission JOIN app.permission USING (permission_key)
      WHERE role_id = $1 AND status = 'active' ORDER BY permission_key`,
    [roleId],
  );
  return rows.map((row) => row.permission_key);
}

/** What an audit record calls one person's holding of one role. */
export const assignmentKey = (userId: string, roleName: string): string =>
  `${userRef(userId)}/${roleName}`;
