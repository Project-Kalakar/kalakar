import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';

const closure = (
  action: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType: 'cluster_closure',
  serviceId: SERVICE,
  entityIdPattern: UUID_V7,
  action,
  changeKind,
  retentionClass: 'standard',
  description,
});

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  closure(
    'recorded',
    'create',
    'Close a cluster for some days, taking its planned departures away',
  ),
  closure('changed', 'update', "Widen or narrow a cluster's closure"),
  closure('removed', 'delete', "Remove a cluster's closure, planning its departures again"),
];
