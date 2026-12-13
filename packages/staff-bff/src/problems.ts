import type { BffResponse } from '@kalakar/contracts';
import type { AdminProblem } from '@kalakar/contracts/admin';
import { NotPermitted } from '@kalakar/permissions';

/** What a console is told went wrong: a status, words for the person, and a code to quote. */
export function problem(
  status: number,
  title: string,
  detail: Omit<AdminProblem, 'status' | 'title'> = {},
): BffResponse {
  return { status, body: { status, title, ...detail } satisfies AdminProblem };
}

/** The code an error of ours carries, or undefined for one that is not a refusal at all. */
export function codeOf(error: unknown): string | undefined {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined;
}

/** A refusal every staff console can meet: not permitted, or the sign-in itself. */
export function accessProblem(error: unknown): BffResponse | undefined {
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
  const code = codeOf(error);
  if (code === 'AUTH.REFUSED' || code === 'AUTH.SESSION_OVER') {
    return problem(401, 'Sign-in refused', { code });
  }
  if (code === 'AUTH.WRONG_CODE') {
    return problem(422, 'Enter a new code from your authenticator', { code });
  }
  return undefined;
}
