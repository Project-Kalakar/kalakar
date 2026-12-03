import type { Pool, Tx } from '@kalakar/db';
import { ROLES } from '../domain/roles.js';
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
  const seeded = ROLES.find((role) => role.name === row.role_name);
  const invitable = seeded?.invitable ?? !(row.is_system_role || row.role_name.startsWith('SYS_'));
  return { roleId: row.role_id, name: row.role_name, invitable };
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
