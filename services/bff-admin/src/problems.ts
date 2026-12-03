import type { BffResponse } from '@kalakar/contracts';
import type { AdminProblem } from '@kalakar/contracts/admin';
import { NotPermitted } from '@kalakar/permissions';

export function problem(
  status: number,
  title: string,
  detail: Omit<AdminProblem, 'status' | 'title'> = {},
): BffResponse {
  return { status, body: { status, title, ...detail } satisfies AdminProblem };
}

export function domainProblem(error: unknown): BffResponse | undefined {
  if (error instanceof NotPermitted) {
    const { decision } = error;
    switch (decision.kind) {
      case 'step_up_required':
        return problem(403, 'Verify with your authenticator', {
          code: 'ACCESS.STEP_UP_REQUIRED',
          factor: decision.factor,
        });
      case 'approval_required':
        return problem(403, 'Second-person approval required', {
          code: 'ACCESS.APPROVAL_REQUIRED',
        });
      case 'out_of_scope':
        return problem(403, 'Outside your assigned scope', { code: 'ACCESS.OUT_OF_SCOPE' });
      case 'deny':
        return problem(
          decision.reason === 'ACCESS.SESSION_OVER' ||
            decision.reason === 'ACCESS.ACCOUNT_NOT_ACTIVE'
            ? 401
            : 403,
          'Access refused',
          { code: decision.reason },
        );
    }
  }
  if (!(error instanceof Error) || !('code' in error) || typeof error.code !== 'string') return;
  switch (error.code) {
    case 'AUTH.REFUSED':
    case 'AUTH.SESSION_OVER':
      return problem(401, 'Sign-in refused', { code: error.code });
    case 'AUTH.WRONG_CODE':
      return problem(422, 'Enter a new code from your authenticator', { code: error.code });
    case 'AUTH.WEAK_PASSWORD':
    case 'AUTH.LEAKED_PASSWORD':
    case 'AUTH.REUSED_PASSWORD':
      return problem(422, 'Choose a different password', { code: error.code });
    case 'AUTH.LEAK_CHECK_UNAVAILABLE':
      return problem(503, 'Password checking is unavailable', { code: error.code });
    case 'INVITE.NOT_USABLE':
      return problem(409, 'This invitation cannot be used', { code: error.code });
    case 'PRIVACY.UNKNOWN_PERSON':
    case 'PRIVACY.UNKNOWN_REQUEST':
      return problem(404, 'The subject or request was not found', { code: error.code });
    case 'PRIVACY.WRONG_STATE':
      return problem(409, 'The rights request has changed state', { code: error.code });
    case 'PRIVACY.SAME_PERSON':
      return problem(403, 'Another staff member must approve this request', { code: error.code });
    case 'PRIVACY.SUPPRESSION_UNAVAILABLE':
      return problem(503, 'The suppression service is required before erasure can run', {
        code: error.code,
      });
    case 'APPROVAL.UNKNOWN':
      return problem(404, 'Approval request not found', { code: error.code });
    case 'APPROVAL.SAME_PERSON':
      return problem(403, 'Another staff member must decide this request', { code: error.code });
    case 'APPROVAL.WRONG_STATE':
      return problem(409, 'This request is no longer pending', { code: error.code });
    case 'APPROVAL.BAD_JUSTIFICATION':
    case 'APPROVAL.NOT_DUAL_CONTROL':
      return problem(422, 'Check the approval details', { code: error.code });
    case 'INVITE.BAD_EMAIL':
      return problem(422, 'Check the staff email address', { code: error.code });
    case 'INVITE.ALREADY_A_USER':
      return problem(409, 'This address already has an account', { code: error.code });
    case 'INVITE.ROLE_NOT_INVITABLE':
    case 'ROLE.BEYOND_OWN_AUTHORITY':
    case 'ROLE.MACHINE':
    case 'ROLE.SELF':
    case 'USER.SELF':
      return problem(403, 'This staff change is refused', { code: error.code });
    case 'ROLE.UNKNOWN':
    case 'USER.UNKNOWN':
      return problem(404, 'The account or role was not found', { code: error.code });
    case 'ROLE.ALREADY_HELD':
    case 'ROLE.NOT_HELD':
    case 'ROLE.LAST_SUPER_ADMIN':
    case 'USER.WRONG_STATE':
      return problem(409, 'This change is unavailable in the current state', { code: error.code });
    default:
      return undefined;
  }
}
