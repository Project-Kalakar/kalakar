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

const batch = (
  action: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType: 'batch',
  serviceId: SERVICE,
  entityIdPattern: '^batch_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
  action,
  changeKind,
  retentionClass: 'standard',
  description,
});

const consignment = (
  action: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType: 'consignment',
  serviceId: SERVICE,
  entityIdPattern: UUID_V7,
  action,
  changeKind,
  retentionClass: 'financial',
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
  batch('created', 'create', 'Take a planned departure for a batch'),
  batch('opened', 'update', 'Open a batch to pieces'),
  batch('abandoned', 'update', 'Abandon a batch before it is sealed, for a reason'),
  batch('line_added', 'create', 'Put a piece on a batch, against its signed receipt'),
  batch('line_removed', 'delete', 'Take a piece off a batch before it is sealed'),
  batch('sealed', 'update', 'Seal a batch, freezing its manifest'),
  batch('dispatched', 'update', 'Record that a batch left its cluster'),
  batch('in_transit', 'update', 'Record that the carrier has a batch moving'),
  batch('arrived', 'update', 'Record that a batch reached the hub'),
  batch('line_checked', 'update', 'Check one line of a batch against what arrived'),
  batch('discrepancy_raised', 'create', 'Raise a disagreement between a manifest and what arrived'),
  batch('discrepancy_settled', 'update', "Settle a batch's discrepancy, or write off its loss"),
  batch('reconciled', 'update', 'Finish the reconciliation of a batch'),
  batch('freight_recorded', 'create', 'Record what moving a batch cost'),
  batch('freight_removed', 'delete', 'Remove a freight cost entered by mistake'),
  batch('closed', 'update', 'Close a batch, its freight spread over its lines'),
  consignment('labelled', 'create', 'Record a parcel a carrier printed a label for'),
  consignment('status_changed', 'update', "Move a parcel's status along, or end it for a reason"),
];
