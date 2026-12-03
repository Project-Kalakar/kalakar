import { isUuid } from '@kalakar/ids';
import { z } from 'zod';
import { defineEvent } from './define.js';

// DM-02 §13. An identity event may carry tokens and identifiers; never a credential, a factor's
// secret or a contact detail.
const topic = 'kalakar.identity.user.v1';
const aggregateType = 'user_account';
const uuid = z.string().refine(isUuid);
const token = z.string().regex(/^tok_[0-9A-HJKMNP-TV-Z]{26}$/);
const user = z.string().regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const permission = z.string().regex(/^[a-z][a-z_]*[.][a-z][a-z_.]*$/);
const roleName = z.string().regex(/^[A-Z][A-Z0-9_]{2,31}$/);
const instant = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z$/);

export const UserRegistered = defineEvent({
  topic,
  eventType: 'UserRegistered',
  eventVersion: 1,
  aggregateType,
  payload: {
    user_id: uuid,
    user_kind: z.enum(['buyer', 'artisan', 'staff', 'corporate_contact', 'system']),
    email_token: token.nullable(),
    phone_token: token.nullable(),
    full_name_token: token.nullable(),
  },
});

/** Both permission sets, so that a widened role is seen and not only inferred (DM-02 §13). */
const roleChange = {
  user_id: uuid,
  role_id: uuid,
  role_name: roleName,
  assignment_id: uuid,
  scopes: z.array(
    z.strictObject({
      kind: z.enum(['cluster', 'craft', 'value_ceiling']),
      ref: uuid.nullable(),
      ceiling_minor: z
        .string()
        .regex(/^[0-9]+$/)
        .nullable(),
      currency: z.string().length(3).nullable(),
    }),
  ),
  permissions_before: z.array(permission),
  permissions_after: z.array(permission),
};

export const RoleGranted = defineEvent({
  topic,
  eventType: 'RoleGranted',
  eventVersion: 1,
  aggregateType,
  payload: roleChange,
});

export const RoleRevoked = defineEvent({
  topic,
  eventType: 'RoleRevoked',
  eventVersion: 1,
  aggregateType,
  payload: roleChange,
});

export const MfaEnrolled = defineEvent({
  topic,
  eventType: 'MfaEnrolled',
  eventVersion: 1,
  aggregateType,
  payload: { user_id: uuid, factor_kind: z.enum(['totp', 'webauthn']), label: z.string().max(60) },
});

export const InvitationAccepted = defineEvent({
  topic,
  eventType: 'InvitationAccepted',
  eventVersion: 1,
  aggregateType,
  payload: {
    invitation_id: uuid,
    invited_by: user,
    accepted_by: user,
    role_id: uuid,
    role_name: roleName,
    ip_token: token.nullable(),
  },
});

export const StepUpPerformed = defineEvent({
  topic,
  eventType: 'StepUpPerformed',
  eventVersion: 1,
  aggregateType,
  payload: {
    user_id: uuid,
    session_id: uuid,
    factor: z.enum(['totp', 'webauthn']),
    /** What the person was about to do, when they said. */
    permission: permission.nullable(),
    elevated_until: instant,
  },
});
