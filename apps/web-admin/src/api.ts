import {
  ADMIN_PREFIX,
  ADMIN_REQUEST_HEADER,
  adminOperations,
  adminProblem,
  type AdminInput,
  type AdminOperation,
  type AdminOutput,
  type AdminProblem,
} from '@kalakar/contracts/admin';

export type Session = AdminOutput<'session'>;

export class RequestError extends Error {
  constructor(
    readonly problem: AdminProblem,
    readonly correlationId: string | null,
  ) {
    super(problem.title);
  }
}

export const expired = (error: unknown): boolean =>
  error instanceof RequestError && error.problem.status === 401;

export async function request<K extends AdminOperation>(
  key: K,
  input: AdminInput<K>,
): Promise<AdminOutput<K>> {
  const operation = adminOperations[key];
  const response = await fetch(ADMIN_PREFIX + operation.path, {
    method: operation.method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(operation.method === 'GET'
      ? {}
      : {
          headers: {
            ...(input === null ? {} : { 'content-type': 'application/json' }),
            [ADMIN_REQUEST_HEADER]: '1',
          },
          ...(input === null ? {} : { body: JSON.stringify(input) }),
        }),
  });
  const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  const correlationId = response.headers.get('x-correlation-id');
  if (!response.ok) {
    const parsed = adminProblem.safeParse(payload);
    throw new RequestError(
      parsed.success
        ? parsed.data
        : { status: response.status, title: 'The request could not be completed' },
      correlationId,
    );
  }
  const result = operation.output.safeParse(payload);
  if (!result.success) {
    throw new RequestError({ status: 502, title: 'The response could not be read' }, correlationId);
  }
  return result.data as AdminOutput<K>;
}

let renewing: Promise<Session> | undefined;

async function renew(): Promise<Session> {
  // Another tab may have already rotated the refresh cookie before we got the lock.
  try {
    return await request('session', null);
  } catch (error) {
    if (!expired(error)) throw error;
  }
  await request('refresh', null);
  return request('session', null);
}

function refreshSession(): Promise<Session> {
  const browser: { readonly locks?: LockManager } = navigator;
  renewing ??= (
    browser.locks === undefined ? renew() : browser.locks.request('kalakar-admin-session', renew)
  ).finally(() => {
    renewing = undefined;
  });
  return renewing;
}

export async function restoreSession(): Promise<Session> {
  try {
    return await request('session', null);
  } catch (error) {
    if (!expired(error)) throw error;
    return refreshSession();
  }
}

let sessionOver: () => void = () => undefined;

/** What the console does when its session turns out to have ended: revoked, suspended or expired. */
export function onSessionOver(listener: () => void): void {
  sessionOver = listener;
}

export async function call<K extends AdminOperation>(
  key: K,
  input: AdminInput<K>,
): Promise<AdminOutput<K>> {
  try {
    return await request(key, input);
  } catch (error) {
    if (!expired(error)) throw error;
  }
  try {
    await refreshSession();
  } catch (error) {
    if (expired(error)) sessionOver();
    throw error;
  }
  return request(key, input);
}

export function errorMessage(error: unknown): string {
  if (!(error instanceof RequestError)) return 'The console could not reach the server.';
  const detail = error.problem.code;
  const reference = error.correlationId;
  return [error.message, detail, reference].filter(Boolean).join(' · ');
}
