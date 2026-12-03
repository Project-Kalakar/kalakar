import { createPool, databaseSettings, transaction, type Pool, type Tx } from '@kalakar/db';
import {
  CATALOGUE_VERSION,
  catalogueRows,
  permissionSpec,
  SYSTEM_PRINCIPALS,
  type Permission,
} from '@kalakar/permissions';
import { IdentityError } from '../domain/errors.js';
import { ROLES } from '../domain/roles.js';
import { userRef } from '../application/ids.js';

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Mirrors the catalogue (DM-02 §06), as the owner: the application may not write it, or one statement
 * could take step-up off every payout. A key that is gone is retired, never deleted. Returns the keys
 * that are new.
 */
export async function syncCatalogue(env: Env): Promise<readonly Permission[]> {
  const pool = createPool({
    ...databaseSettings(env, 'kalakar_identity', 'migrator'),
    max: 1,
  });
  try {
    return await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      await tx.query('SET LOCAL ROLE kalakar_identity_owner');
      const added: Permission[] = [];
      for (const row of catalogueRows()) {
        const { rowCount } = await tx.query(
          `INSERT INTO app.permission
             (permission_key, permission_group, sensitivity, machine_eligible, description,
              catalogue_version)
           VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (permission_key) DO NOTHING`,
          [
            row.key,
            row.group,
            row.sensitivity,
            row.machineEligible,
            row.description,
            CATALOGUE_VERSION,
          ],
        );
        if (rowCount === 1) added.push(row.key);
        else {
          // A changed sensitivity cascades to every grant, and through them to every role.
          await tx.query(
            `UPDATE app.permission
                SET permission_group = $2, sensitivity = $3, machine_eligible = $4,
                    description = $5, catalogue_version = $6, status = 'active', retired_at = NULL
              WHERE permission_key = $1
                AND (permission_group, sensitivity, machine_eligible, description,
                     catalogue_version, status) IS DISTINCT FROM ($2, $3, $4, $5, $6, 'active')`,
            [
              row.key,
              row.group,
              row.sensitivity,
              row.machineEligible,
              row.description,
              CATALOGUE_VERSION,
            ],
          );
        }
      }
      await tx.query(
        `UPDATE app.permission SET status = 'retired', retired_at = clock_timestamp()
          WHERE status = 'active' AND permission_key <> ALL($1::text[])`,
        [catalogueRows().map(({ key }) => key)],
      );
      return added;
    });
  } finally {
    await pool.end();
  }
}

/** Refuses to start on a mirror that is not this release's catalogue: fails closed (DM-02 §06). */
export async function checkCatalogue(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{
    permission_key: string;
    permission_group: string;
    sensitivity: string;
    machine_eligible: boolean;
    catalogue_version: number;
  }>(
    `SELECT permission_key, permission_group, sensitivity, machine_eligible, catalogue_version
       FROM app.permission WHERE status = 'active'`,
  );
  const mirror = new Map(rows.map((row) => [row.permission_key, row]));
  const code = catalogueRows();
  for (const row of code) {
    const found = mirror.get(row.key);
    if (
      found?.permission_group !== row.group ||
      found.sensitivity !== row.sensitivity ||
      found.machine_eligible !== row.machineEligible ||
      found.catalogue_version !== CATALOGUE_VERSION
    ) {
      throw new IdentityError('CATALOGUE.MIRROR_DIFFERS', row.key);
    }
  }
  if (mirror.size !== code.length) throw new IdentityError('CATALOGUE.MIRROR_DIFFERS', 'extra');
}

/**
 * Seeds the roles and the machines' accounts, as the application. A role that is there already is
 * left as an administrator has made it; a permission that is new in this release joins the roles that
 * list it. Who holds a role is never seeded (decision 0021).
 */
export async function seedRoles(
  pool: Pool,
  newKeys: readonly Permission[],
  now: Date,
): Promise<void> {
  await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
    for (const role of ROLES) {
      const isNew = await insertRole(tx, role, now);
      await grant(
        tx,
        role.roleId,
        isNew ? role.permissions : role.permissions.filter((key) => newKeys.includes(key)),
        now,
      );
    }
    for (const principal of Object.values(SYSTEM_PRINCIPALS)) {
      const role = {
        roleId: principal.roleId,
        name: principal.roleName,
        description: principal.description,
        isSystem: false,
      };
      await insertRole(tx, role, now);
      await grant(tx, principal.roleId, principal.permissions, now);
      await tx.query(
        `INSERT INTO app.user_account
           (user_id, display_id, user_kind, is_system_principal, registered_at)
         VALUES ($1, $2, 'system', true, $3) ON CONFLICT (user_id) DO NOTHING`,
        [principal.userId, userRef(principal.userId), now],
      );
      await tx.query(
        `INSERT INTO app.role_assignment
           (assignment_id, user_id, role_id, is_system_principal, max_sensitivity, assigned_at)
         SELECT $1, $1, r.role_id, true, r.max_sensitivity, $3
           FROM app.role r WHERE r.role_id = $2
         ON CONFLICT (user_id, role_id) DO NOTHING`,
        [principal.userId, principal.roleId, now],
      );
    }
  });
}

/** Presence and counts, after seeding and at every start (DM-00 §20). */
export async function checkRoles(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ role_name: string; is_system_role: boolean }>(
    `SELECT role_name, is_system_role FROM app.role WHERE role_id = ANY($1::uuid[])`,
    [ROLES.map(({ roleId }) => roleId)],
  );
  for (const role of ROLES) {
    const found = rows.find((row) => row.role_name === role.name);
    if (found?.is_system_role !== role.isSystem) {
      throw new IdentityError('SEED.MISSING', role.name);
    }
  }
  const { rowCount } = await pool.query(
    `SELECT 1 FROM app.user_account WHERE user_id = ANY($1::uuid[]) AND is_system_principal`,
    [Object.values(SYSTEM_PRINCIPALS).map(({ userId }) => userId)],
  );
  if (rowCount !== Object.keys(SYSTEM_PRINCIPALS).length) {
    throw new IdentityError('SEED.MISSING', 'system principals');
  }
}

async function insertRole(
  tx: Tx,
  role: {
    readonly roleId: string;
    readonly name: string;
    readonly description: string;
    readonly isSystem: boolean;
  },
  now: Date,
): Promise<boolean> {
  const { rowCount } = await tx.query(
    `INSERT INTO app.role (role_id, role_name, description, is_system_role, created_at)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`,
    [role.roleId, role.name, role.description, role.isSystem, now],
  );
  return rowCount === 1;
}

async function grant(
  tx: Tx,
  roleId: string,
  keys: readonly Permission[],
  now: Date,
): Promise<void> {
  for (const key of keys) {
    await tx.query(
      `INSERT INTO app.role_permission (role_id, permission_key, sensitivity, granted_at)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [roleId, key, permissionSpec(key).sensitivity, now],
    );
  }
}
