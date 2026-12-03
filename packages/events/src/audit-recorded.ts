import { isUuid } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

const uuid = z.string().refine(isUuid);
const vaultToken = z.string().regex(/^tok_[0-9A-HJKMNP-TV-Z]{26}$/);
/** Changed fields, names dotted for a nested path, every value a string or null (DM-17 §06). */
const flatMap = z
  .record(z.string(), z.string().nullable())
  .refine((map) => Object.keys(map).length > 0);

/**
 * The one event every service and engine writes (DM-17 §03). SVC-18 owns this schema. The
 * `audit` package builds it, and checks the rules that span fields.
 */
export const AuditRecorded = defineEvent({
  topic: 'kalakar.platform.audit.v1',
  eventType: 'AuditRecorded',
  eventVersion: 1,
  aggregateType: 'audit_record',
  payload: {
    service_id: z.string().regex(/^(SVC|ENG)-[0-9]{2}$/),
    entity_type: z.string().regex(/^[a-z][a-z_]*$/),
    entity_id: z.string().min(1),
    action: z.string().regex(/^[a-z][a-z_]*$/),
    change_kind: z.enum(['create', 'update', 'delete', 'command']),
    permission_used: z.string().regex(/^[a-z_]+(\.[a-z_]+)+$/),
    granted_via: z.enum(['role', 'direct_grant']),
    role_id: uuid.nullable(),
    session_id: uuid.nullable(),
    elevation: z.enum(['none', 'step_up', 'dual_control', 'break_glass']),
    elevation_id: uuid.nullable(),
    approved_by: z
      .string()
      .regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/)
      .nullable(),
    ip_token: vaultToken.nullable(),
    user_agent_token: vaultToken.nullable(),
    before: flatMap.nullable(),
    after: flatMap.nullable(),
  },
});
