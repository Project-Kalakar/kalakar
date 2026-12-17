import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

const returnRequest = (action: string, description: string): AuditAction => ({
  entityType: 'return_request',
  serviceId: SERVICE,
  entityIdPattern: UUID_V7,
  action,
  changeKind: 'update',
  retentionClass: 'standard',
  description,
});

/** What a person does to an order that SVC-09 audits (decision 0100). */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  returnRequest('decided', 'Approve or decline a return, with the reasoning'),
  returnRequest('received', 'Record a returned object received and inspected at the hub'),
];
