import type { AuditAction } from '@kalakar/contracts';
import { ENGINE } from '../application/desk.js';

/**
 * DM-17 seeds ENG-03's vocabulary itself (its "six engines' actions", DM-18 §03): the entity
 * `pricing_bands`, a version's `rule_…` display ID, and three verbs. These rows are those, so
 * registering them changes nothing; they are never reworded.
 */
const of = (action: string, what: string): AuditAction => ({
  entityType: 'pricing_bands',
  serviceId: ENGINE,
  entityIdPattern: '^rule_[0-7][0-9A-HJKMNP-TV-Z]{25}$',
  action,
  changeKind: action === 'version_created' ? 'create' : 'update',
  retentionClass: 'standard',
  description: `pricing_bands: ${what}`,
});

export const AUDIT_ACTIONS: readonly AuditAction[] = [
  of('version_created', 'a rule version drafted'),
  of('version_approved', 'approved by another person'),
  of('version_superseded', 'closed by its successor'),
];
