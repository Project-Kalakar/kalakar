import type { AuditAction } from '@kalakar/contracts';

const USER = '^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$';
const UUID = '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
const ASSIGNMENT = '^user_[0-7][0-9A-HJKMNP-TV-Z]{25}/[A-Z][A-Z0-9_]{2,31}$';

const row = (
  entityType: string,
  entityIdPattern: string,
  action: string,
  changeKind: AuditAction['changeKind'],
  description: string,
): AuditAction => ({
  entityType,
  action,
  serviceId: 'SVC-01',
  entityIdPattern,
  changeKind,
  // None of these is a financial action, the one kind blueprint §17 gives a period for.
  retentionClass: 'standard',
  description,
});

/**
 * What SVC-01 audits (DM-17 §09). Sign-ins, refreshes and step-ups are in its own log (DM-02 §12). A
 * type has no display prefix where DM-00 registers none: its row's UUID names it.
 */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  row('user_account', USER, 'registered', 'create', 'An account made'),
  row('user_account', USER, 'activated', 'update', 'An account made active by its authenticator'),
  row('user_account', USER, 'suspended', 'update', 'An account suspended'),
  row('user_account', USER, 'reinstated', 'update', 'An account reinstated'),
  row('user_account', USER, 'password_changed', 'command', 'A password changed by its holder'),
  row('user_account', USER, 'erased', 'update', 'An account closed by an erasure'),
  row('user_account', USER, 'name_recorded', 'update', "A buyer's name kept from Google"),
  row('invitation', UUID, 'issued', 'create', 'A named address invited to a role'),
  row('invitation', UUID, 'revoked', 'update', 'An invitation withdrawn'),
  row('invitation', UUID, 'accepted', 'update', 'An invitation taken up'),
  row('oauth_identity', UUID, 'linked', 'create', 'A Google account linked to a buyer'),
  row('mfa_enrolment', UUID, 'started', 'create', 'An authenticator being enrolled'),
  row('mfa_enrolment', UUID, 'activated', 'update', 'An authenticator shown to work'),
  row('mfa_enrolment', UUID, 'revoked', 'update', 'An authenticator withdrawn'),
  row('role_assignment', ASSIGNMENT, 'granted', 'update', 'A role given'),
  row('role_assignment', ASSIGNMENT, 'revoked', 'update', 'A role taken away'),
  row('dual_control_request', UUID, 'requested', 'create', 'A second person asked for'),
  row('dual_control_request', UUID, 'approved', 'update', 'Approved by a second person'),
  row('dual_control_request', UUID, 'rejected', 'update', 'Refused by a second person'),
  row('dual_control_request', UUID, 'used', 'update', 'An approval used, once'),
];
