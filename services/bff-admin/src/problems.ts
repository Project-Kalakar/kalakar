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
    default:
      return undefined;
  }
}
