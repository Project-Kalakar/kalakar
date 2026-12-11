import type { AuditAction } from '@kalakar/contracts';
import { SERVICE } from '../application/deps.js';

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  {
    entityType: 'piece',
    serviceId: SERVICE,
    entityIdPattern: '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
    action: 'created',
    changeKind: 'create',
    retentionClass: 'standard',
    description: 'Create a piece, in draft, with how it is held',
  },
  {
    entityType: 'piece',
    serviceId: SERVICE,
    entityIdPattern: '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
    action: 'reference_set',
    changeKind: 'command',
    retentionClass: 'standard',
    description: 'Keep the verification reference Provenance minted for a piece (set once)',
  },
  {
    entityType: 'piece',
    serviceId: SERVICE,
    entityIdPattern: '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
    action: 'tag_printed',
    changeKind: 'command',
    retentionClass: 'standard',
    description: "Record that a tag carrying the piece's reference was put on it",
  },
  {
    entityType: 'piece',
    serviceId: SERVICE,
    entityIdPattern: '^piece_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
    action: 'tag_reprinted',
    changeKind: 'command',
    retentionClass: 'standard',
    description: 'Retire a live tag for a reason and record its reprint',
  },
  {
    entityType: 'rule_version',
    serviceId: SERVICE,
    entityIdPattern: '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$',
    action: 'activated',
    changeKind: 'create',
    retentionClass: 'standard',
    description: 'Put an approved hold.rules version in force (decisions 0041, 0056)',
  },
];
