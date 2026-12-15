import type { AuditAction } from '@kalakar/contracts';
import { ENGINE } from '../application/desk.js';

/** Registered for good (DM-17): never reworded. */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  {
    entityType: 'pricing_bands',
    serviceId: ENGINE,
    entityIdPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    action: 'activated',
    changeKind: 'create',
    retentionClass: 'standard',
    description:
      "Put a pricing.bands version in force: the crafts' classes, approved by a second person",
  },
];
