import { z } from 'zod';

const empty = z.null();
const userRef = z.string().regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const instant = z.iso.datetime();
const email = z.email().max(254);
const password = z.string().min(1);
const code = z.string().regex(/^[0-9]{6}$/);
const permission = z.string().regex(/^[a-z][a-z0-9_.]+$/);
const uuid = z.uuidv7();
const roleName = z.string().regex(/^[A-Z][A-Z0-9_]{2,31}$/);
const reasonCode = z.string().regex(/^[A-Z]+\.[A-Z_]+$/);
const staffStatus = z.enum(['active', 'suspended', 'locked', 'pending_activation', 'closed']);
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const approval = z.object({
  requestId: uuid,
  permission,
  subjectRef: z.string(),
  justification: z.string(),
  requestedBy: userRef,
  requestedAt: instant,
  expiresAt: instant,
});

const auditCursor = uuid.optional();
const auditPageFields = { after: auditCursor };
const auditEntityKey = z.string().regex(/^[A-Za-z0-9_:/.-]+$/);
const auditFilter = z.discriminatedUnion('by', [
  z.strictObject({
    by: z.literal('entity'),
    entityType: z.string().regex(/^[a-z][a-z_]*$/),
    entityId: auditEntityKey,
    ...auditPageFields,
  }),
  z.strictObject({
    by: z.literal('person'),
    person: auditEntityKey,
    as: z.enum(['actor', 'on_behalf_of', 'approver']),
    ...auditPageFields,
  }),
  z.strictObject({
    by: z.literal('request'),
    correlationId: z.string().regex(/^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/),
    ...auditPageFields,
  }),
]);
const auditDiff = z.record(z.string(), z.string().nullable()).nullable();
const auditPage = z.object({
  lines: z.array(
    z.object({
      auditRef: z.string(),
      occurredAt: instant,
      recordedAt: instant,
      service: z.string(),
      entityType: z.string(),
      entityId: z.string(),
      action: z.string(),
      changeKind: z.enum(['create', 'update', 'delete', 'command']),
      actor: z.string(),
      onBehalfOf: z.string().nullable(),
      permissionUsed: z.string(),
      grantedVia: z.enum(['role', 'direct_grant']),
      roleId: z.string().nullable(),
      sessionId: z.string().nullable(),
      elevation: z.enum(['none', 'step_up', 'dual_control', 'break_glass']),
      elevationId: z.string().nullable(),
      approvedBy: z.string().nullable(),
      before: auditDiff,
      after: auditDiff,
      correlationId: z.string(),
      causationId: z.string().nullable(),
      isSynthetic: z.boolean(),
    }),
  ),
  next: uuid.nullable(),
});

function operation<I extends z.ZodType, O extends z.ZodType>(
  method: 'GET' | 'POST',
  path: string,
  input: I,
  output: O,
  options: { readonly public?: true; readonly access?: string } = {},
) {
  return { method, path, input, output, ...options };
}

export const ADMIN_PREFIX = '/api/admin';
export const ADMIN_ACCESS_COOKIE = '__Secure-kalakar-admin-access';
export const ADMIN_REFRESH_COOKIE = '__Secure-kalakar-admin-refresh';
export const ADMIN_REQUEST_HEADER = 'x-kalakar-admin';

export const adminOperations = {
  session: operation(
    'GET',
    '/session',
    empty,
    z.object({
      userRef,
      isSynthetic: z.boolean(),
      elevatedUntil: instant.nullable(),
      sessionExpiresAt: instant,
      permissions: z.array(permission),
    }),
  ),
  signIn: operation('POST', '/auth/sign-in', z.strictObject({ email, password, code }), empty, {
    public: true,
  }),
  acceptInvitation: operation(
    'POST',
    '/auth/accept-invitation',
    z.strictObject({ token: secret, password, fullName: z.string().trim().min(1).max(256) }),
    z.object({ userRef, otpauthUri: z.string() }),
    { public: true },
  ),
  completeEnrolment: operation(
    'POST',
    '/auth/complete-enrolment',
    z.strictObject({ email, password, code, newPassword: password.optional() }),
    empty,
    { public: true },
  ),
  refresh: operation('POST', '/auth/refresh', empty, empty, { public: true }),
  stepUp: operation(
    'POST',
    '/auth/step-up',
    z.strictObject({ code }),
    z.object({ elevatedUntil: instant }),
  ),
  signOut: operation('POST', '/auth/sign-out', empty, empty),
  audit: operation('POST', '/audit/search', auditFilter, auditPage),
  pendingApprovals: operation('GET', '/approvals/inbox', empty, z.array(approval)),
  ownApprovals: operation(
    'GET',
    '/approvals/mine',
    empty,
    z.array(
      approval.extend({
        state: z.enum(['pending', 'approved', 'rejected', 'expired', 'used']),
      }),
    ),
  ),
  requestSuperAdmin: operation(
    'POST',
    '/approvals/super-admin',
    z.strictObject({
      userRef,
      justification: z.string().trim().min(10).max(500),
    }),
    z.object({ requestId: uuid, expiresAt: instant }),
  ),
  decideApproval: operation(
    'POST',
    '/approvals/decide',
    z.strictObject({
      requestId: uuid,
      decision: z.enum(['approved', 'rejected']),
      reasonCode: reasonCode.optional(),
    }),
    empty,
  ),
  staff: operation(
    'GET',
    '/staff',
    empty,
    z.array(
      z.strictObject({
        userRef,
        status: staffStatus,
        roles: z.array(roleName),
      }),
    ),
  ),
  roles: operation(
    'GET',
    '/roles',
    empty,
    z.array(
      z.object({
        name: roleName,
        description: z.string(),
        permissions: z.array(permission),
        invitable: z.boolean(),
        assignable: z.boolean(),
      }),
    ),
  ),
  pendingInvitations: operation(
    'GET',
    '/invitations',
    empty,
    z.array(
      z.object({
        invitationId: uuid,
        roleName,
        expiresAt: instant,
      }),
    ),
  ),
  invite: operation(
    'POST',
    '/invitations/create',
    z.strictObject({ email, roleName }),
    z.object({ invitationId: uuid, expiresAt: instant, token: secret }),
  ),
  revokeInvitation: operation(
    'POST',
    '/invitations/revoke',
    z.strictObject({ invitationId: uuid }),
    empty,
  ),
  suspend: operation('POST', '/staff/suspend', z.strictObject({ userRef, reasonCode }), empty),
  reinstate: operation('POST', '/staff/reinstate', z.strictObject({ userRef }), empty),
  grantRole: operation(
    'POST',
    '/roles/grant',
    z.strictObject({ userRef, roleName, approvalId: uuid.optional() }),
    empty,
  ),
  revokeRole: operation(
    'POST',
    '/roles/revoke',
    z.strictObject({ userRef, roleName, reasonCode }),
    empty,
  ),
} as const;

export type AdminOperation = keyof typeof adminOperations;
export type AdminInput<K extends AdminOperation> = z.infer<(typeof adminOperations)[K]['input']>;
export type AdminOutput<K extends AdminOperation> = z.infer<(typeof adminOperations)[K]['output']>;
export const adminOperationIds = Object.keys(adminOperations) as AdminOperation[];

export const adminProblem = z.object({
  status: z.number().int(),
  title: z.string(),
  code: z.string().optional(),
  factor: z.enum(['totp', 'webauthn']).optional(),
});

export type AdminProblem = z.infer<typeof adminProblem>;
