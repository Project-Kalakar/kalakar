import type { AuditAction } from '@kalakar/contracts';

const displayId = (prefix: string): string => `^${prefix}_[0-7][0-9A-HJKMNP-TV-Z]{25}$`;

const row = (
  entityType: string,
  entityIdPattern: string,
  action: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType,
  action,
  serviceId: 'SVC-20',
  entityIdPattern,
  changeKind,
  // None of these is a financial action, the one kind blueprint §17 gives a period for.
  retentionClass: 'standard',
  description,
});

const principal = displayId('principal');
const request = displayId('dsar');
const notice = '^[a-z][a-z_.]{2,39}@[0-9]+/(en|hi)-IN$';

/** What SVC-20 audits (DM-17 §09). Rows are never changed or removed once registered. */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  row('principal', principal, 'registered', 'create', 'A person first known to the vault'),
  row(
    'principal',
    principal,
    'status_changed',
    'update',
    'Erasure pending, erased, or active again',
  ),
  row('principal', principal, 'consent_granted', 'update', 'A consent given'),
  row('principal', principal, 'consent_withdrawn', 'update', 'A consent withdrawn'),
  row('vault_token', displayId('tok'), 'corrected', 'update', 'A value corrected on request'),
  row('consent_notice', notice, 'drafted', 'create', "A notice's words drafted"),
  row('consent_notice', notice, 'published', 'update', "A notice's words published"),
  row('consent_notice', notice, 'superseded', 'update', 'A notice closed by its successor'),
  row('rights_request', request, 'lodged', 'create', 'A rights request taken in'),
  row('rights_request', request, 'scope_assessed', 'update', 'What it covers worked out'),
  row('rights_request', request, 'approved', 'update', 'Approved by a second person'),
  row('rights_request', request, 'executing', 'update', 'Suppression recorded; keys may go'),
  row('rights_request', request, 'completed', 'update', 'Done'),
  row('rights_request', request, 'rejected', 'update', 'Refused, with its reason'),
  row('rights_request', request, 'withdrawn', 'update', 'Withdrawn by the person'),
  row('rights_request', request, 'failed', 'update', 'Failed, with its reason'),
];
