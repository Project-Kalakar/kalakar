import { z } from 'zod';

const empty = z.null();
const userRef = z.string().regex(/^user_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const instant = z.iso.datetime();
const email = z.email().max(254);
const password = z.string().min(1).max(1024);
const code = z.string().regex(/^[0-9]{6}$/);
const permission = z.string().regex(/^[a-z][a-z0-9_.]+$/);
const secret = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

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
