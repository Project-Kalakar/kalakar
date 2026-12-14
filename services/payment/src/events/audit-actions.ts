import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

const invoice = (action: string, description: string): AuditAction => ({
  entityType: 'invoice',
  serviceId: SERVICE,
  entityIdPattern: UUID_V7,
  action,
  changeKind: 'create',
  retentionClass: 'financial',
  description,
});

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  invoice('issued', 'Issue an invoice, with the next number of its series'),
  invoice('credited', 'Issue the credit note that reverses an invoice'),
];
