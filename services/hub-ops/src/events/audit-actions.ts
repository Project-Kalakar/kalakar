import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

const UUID_V7 = '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
const PIECE = '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$';

const of =
  (entityType: string, entityIdPattern: string) =>
  (action: string, changeKind: AuditAction['changeKind'], description: string): AuditAction => ({
    entityType,
    serviceId: SERVICE,
    entityIdPattern,
    action,
    changeKind,
    retentionClass: 'standard',
    description,
  });
/** A piece as the hub handles it; the piece's own record is SVC-03's. */
const item = of('hub_item', PIECE);
const bin = of('hub_bin', UUID_V7);
const exception = of('hub_exception', UUID_V7);
const standard = of('hub_standard', UUID_V7);

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  bin('added', 'create', 'Add a bin to a hub'),
  bin('retired', 'update', 'Take an empty bin out of use'),
  item('received', 'create', 'Receive a piece at the hub, once in its life'),
  item('moved', 'update', 'Move a piece to another bin'),
  item('inspected', 'create', "Record a finished inspection against the craft's checklist"),
  item('packed', 'create', 'Pack a piece to the packing specification in force'),
  item('dispatched', 'create', 'Hand a packed piece to a courier, or to who collects it'),
  exception('raised', 'create', "Put something on the hub's queue for a person to settle"),
  exception('claimed', 'update', 'Take up something on the queue'),
  exception('escalated', 'update', 'Escalate something on the queue'),
  exception('resolved', 'update', 'Settle something on the queue for a reason, by a second person'),
  standard('activated', 'create', 'Put a checklist or the packing specification in force'),
];
