import { writeAudit } from '@kalakar/audit';
import type { Tx } from '@kalakar/db';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import type { Authority } from '@kalakar/permissions';
import type { Subject } from '@kalakar/privacy';
import { VaultError } from '../domain/errors.js';
import { FORM, SERVICE } from './deps.js';

export interface Principal {
  readonly principalId: Id<'principal'>;
  readonly status: 'active' | 'erasure_pending' | 'erased';
  readonly isSynthetic: boolean;
}

export interface PrincipalRow extends Record<string, unknown> {
  principal_id: string;
  status: Principal['status'];
  is_synthetic: boolean;
}

export const toPrincipal = (row: PrincipalRow): Principal => ({
  principalId: row.principal_id as Id<'principal'>,
  status: row.status,
  isSynthetic: row.is_synthetic,
});

/**
 * The person, made if new, and locked: the vault's lock order begins here (DM-01 §14). A person
 * first seen is audited under what the caller was doing.
 */
export async function lockOrRegister(
  tx: Tx,
  subject: Subject,
  authority: Authority,
  now: Date,
): Promise<Principal> {
  const { isSynthetic } = authority.context;
  const created = await tx.query<PrincipalRow>(
    `INSERT INTO app.principal (principal_id, subject_type, subject_ref, first_seen_at, is_synthetic)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (subject_type, subject_ref) DO NOTHING
     RETURNING principal_id, status, is_synthetic`,
    [newId('principal', now), subject.type, subject.ref, now, isSynthetic],
  );
  const [fresh] = created.rows;
  if (fresh !== undefined) {
    const principal = toPrincipal(fresh);
    await writeAudit(tx, FORM, {
      ...authority,
      serviceId: SERVICE,
      entityType: 'principal',
      entityId: toDisplayId('principal', principal.principalId),
      action: 'registered',
      change: { kind: 'create', after: { subject_type: subject.type, status: 'active' } },
    });
    return principal;
  }
  const principal = await lockPerson(tx, subject);
  if (principal === null) throw new VaultError('PRIVACY.UNKNOWN_PERSON');
  // A synthetic person and a real one never share a key (DM-01 §15).
  if (principal.isSynthetic !== isSynthetic) throw new VaultError('PRIVACY.SYNTHETIC_MISMATCH');
  return principal;
}

export async function lockPerson(tx: Tx, subject: Subject): Promise<Principal | null> {
  const { rows } = await tx.query<PrincipalRow>(
    `SELECT principal_id, status, is_synthetic FROM app.principal
      WHERE subject_type = $1 AND subject_ref = $2 FOR NO KEY UPDATE`,
    [subject.type, subject.ref],
  );
  return rows[0] === undefined ? null : toPrincipal(rows[0]);
}
