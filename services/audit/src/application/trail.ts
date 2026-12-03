import type { AuditLine, AuditPage, AuditTrail, PageRequest } from '@kalakar/contracts';
import type { Pool } from '@kalakar/db';
import { isUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import { guarded, type AccessContract } from '@kalakar/permissions';

const PAGE = 50;
const LARGEST_PAGE = 100;

/** The trail, for a person who may see it (`system.audit.view`). Reads only. */
export function auditTrail(pool: Pool, access: () => AccessContract): AuditTrail {
  return {
    byEntity: guarded(access, 'system.audit.view', (_authority, input) =>
      page(pool, 'entity_type = $3 AND entity_id = $4', [input.entityType, input.entityId], input),
    ),
    byPerson: guarded(access, 'system.audit.view', (_authority, input) => {
      // Fixed names, never text from the request.
      const column = { actor: 'actor', on_behalf_of: 'on_behalf_of', approver: 'approved_by' }[
        input.as
      ];
      return page(pool, `${column} = $3`, [input.person], input);
    }),
    byCorrelation: guarded(access, 'system.audit.view', (_authority, input) =>
      page(pool, 'correlation_id = $3', [input.correlationId], input),
    ),
  };
}

interface Row extends Record<string, unknown> {
  audit_id: string;
  occurred_at: Date;
  recorded_at: Date;
  service_id: string;
  entity_type: string;
  entity_id: string;
  action: string;
  change_kind: AuditLine['changeKind'];
  actor: string;
  on_behalf_of: string | null;
  permission_used: string;
  granted_via: AuditLine['grantedVia'];
  role_id: string | null;
  session_id: string | null;
  elevation: AuditLine['elevation'];
  elevation_id: string | null;
  approved_by: string | null;
  ip_token: string | null;
  user_agent_token: string | null;
  before_state: AuditLine['before'];
  after_state: AuditLine['after'];
  correlation_id: string;
  causation_id: string | null;
  is_synthetic: boolean;
}

/**
 * One page, newest first. The key is the instant (its millisecond is the ID's), so a page ends at an
 * ID and the next begins below it: nothing is skipped or repeated while new lines arrive.
 */
async function page(
  pool: Pool,
  where: string,
  params: readonly string[],
  request: PageRequest,
): Promise<AuditPage> {
  const limit = Math.min(Math.max(1, Math.trunc(request.limit ?? PAGE)), LARGEST_PAGE);
  const after = request.after !== undefined && isUuidV7(request.after) ? request.after : null;
  const { rows } = await pool.query<Row>(
    `SELECT audit_id, occurred_at, recorded_at, service_id, entity_type, entity_id, action,
            change_kind, actor, on_behalf_of, permission_used, granted_via, role_id, session_id,
            elevation, elevation_id, approved_by, ip_token, user_agent_token, before_state,
            after_state, correlation_id, causation_id, is_synthetic
       FROM app.audit_record
      WHERE ${where} AND ($1::uuid IS NULL OR audit_id < $1::uuid)
      ORDER BY audit_id DESC LIMIT $2`,
    [after, limit + 1, ...params],
  );
  const lines = rows.slice(0, limit);
  return {
    lines: lines.map(toLine),
    next: rows.length > limit ? (lines.at(-1)?.audit_id ?? null) : null,
  };
}

function toLine(row: Row): AuditLine {
  return {
    auditRef: toDisplayId('audit', row.audit_id as Id<'audit'>),
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    service: row.service_id,
    entityType: row.entity_type,
    entityId: row.entity_id,
    action: row.action,
    changeKind: row.change_kind,
    actor: row.actor,
    onBehalfOf: row.on_behalf_of,
    permissionUsed: row.permission_used,
    grantedVia: row.granted_via,
    roleId: row.role_id,
    sessionId: row.session_id,
    elevation: row.elevation,
    elevationId: row.elevation_id,
    approvedBy: row.approved_by,
    ipToken: row.ip_token,
    userAgentToken: row.user_agent_token,
    before: row.before_state,
    after: row.after_state,
    correlationId: row.correlation_id,
    causationId: row.causation_id,
    isSynthetic: row.is_synthetic,
  };
}
