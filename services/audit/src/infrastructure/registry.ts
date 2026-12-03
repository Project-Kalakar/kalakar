import type { AuditAction } from '@kalakar/contracts';
import { createPool, databaseSettings, transaction, type Tx } from '@kalakar/db';

type Env = Readonly<Record<string, string | undefined>>;

export class RegistryError extends Error {
  override readonly name = 'RegistryError';
  constructor(readonly code: 'AUDIT.ACTION_DIFFERS') {
    super(code);
  }
}

/**
 * Registers what the loaded modules audit (DM-17 §09), as the owner: the application only reads the
 * registry. Rows are added and never changed, so one that differs from its producer's is an error to
 * be looked at, not corrected.
 */
export async function registerActions(env: Env, actions: readonly AuditAction[]): Promise<number> {
  const pool = createPool({ ...databaseSettings(env, 'kalakar_audit', 'migrator'), max: 1 });
  try {
    return await transaction(pool, { isolation: 'SERIALIZABLE' }, async (tx) => {
      await tx.query('SET LOCAL ROLE kalakar_audit_owner');
      let added = 0;
      for (const action of actions) added += await register(tx, action);
      return added;
    });
  } finally {
    await pool.end();
  }
}

async function register(tx: Tx, action: AuditAction): Promise<number> {
  const inserted = await tx.query(
    `INSERT INTO app.audit_action
       (entity_type, action, service_id, entity_id_pattern, change_kind, retention_class,
        description)
     VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (entity_type, action) DO NOTHING`,
    [
      action.entityType,
      action.action,
      action.serviceId,
      action.entityIdPattern,
      action.changeKind,
      action.retentionClass,
      action.description,
    ],
  );
  if (inserted.rowCount === 1) return 1;
  // The description may be reworded later; what a record is pinned to may not.
  const { rowCount } = await tx.query(
    `SELECT 1 FROM app.audit_action
      WHERE entity_type = $1 AND action = $2 AND service_id = $3 AND entity_id_pattern = $4
        AND change_kind = $5 AND retention_class = $6`,
    [
      action.entityType,
      action.action,
      action.serviceId,
      action.entityIdPattern,
      action.changeKind,
      action.retentionClass,
    ],
  );
  if (rowCount !== 1) throw new RegistryError('AUDIT.ACTION_DIFFERS');
  return 0;
}
