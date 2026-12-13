import { adminProblem, type AdminProblem } from '@kalakar/contracts/admin';
import {
  OPS_PREFIX,
  OPS_REQUEST_HEADER,
  opsOperations,
  type OpsInput,
  type OpsOperation,
  type OpsOutput,
} from '@kalakar/contracts/ops';

// The hub console's one door (decision 0078): every call goes to bff-ops, on the console's own
// origin, with its own header. Nothing here talks to a service.
export type Session = OpsOutput<'session'>;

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
export const codeOf = (error: unknown): string | undefined =>
  error instanceof RequestError ? error.problem.code : undefined;

async function send(path: string, method: string, input: unknown): Promise<Response> {
  return fetch(OPS_PREFIX + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(method === 'GET'
      ? {}
      : {
          headers: {
            ...(input === null ? {} : { 'content-type': 'application/json' }),
            [OPS_REQUEST_HEADER]: '1',
          },
          ...(input === null ? {} : { body: JSON.stringify(input) }),
        }),
  });
}

async function refused(response: Response): Promise<RequestError> {
  const payload: unknown = await response.json().catch(() => null);
  const parsed = adminProblem.safeParse(payload);
  return new RequestError(
    parsed.success
      ? parsed.data
      : { status: response.status, title: 'The request could not be completed' },
    response.headers.get('x-correlation-id'),
  );
}

export async function request<K extends OpsOperation>(
  key: K,
  input: OpsInput<K>,
): Promise<OpsOutput<K>> {
  const operation = opsOperations[key];
  const response = await send(operation.path, operation.method, input);
  if (!response.ok) throw await refused(response);
  const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
  const result = operation.output.safeParse(payload);
  if (!result.success) {
    throw new RequestError(
      { status: 502, title: 'The response could not be read' },
      response.headers.get('x-correlation-id'),
    );
  }
  return result.data as OpsOutput<K>;
}

let renewing: Promise<Session> | undefined;

async function renew(): Promise<Session> {
  // Another tab may have rotated the refresh cookie before this one got the lock.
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
    browser.locks === undefined ? renew() : browser.locks.request('kalakar-ops-session', renew)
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

/** What the console does when its session has ended: revoked, suspended or expired. */
export function onSessionOver(listener: () => void): void {
  sessionOver = listener;
}

async function renewed<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt();
  } catch (error) {
    if (!expired(error)) throw error;
  }
  try {
    await refreshSession();
  } catch (error) {
    if (expired(error)) sessionOver();
    throw error;
  }
  return attempt();
}

export function call<K extends OpsOperation>(key: K, input: OpsInput<K>): Promise<OpsOutput<K>> {
  return renewed(() => request(key, input));
}

/** The story card's PDF, and what it had to leave out (task 2.13). */
export function storyCard(
  piece: string,
): Promise<{ readonly pdf: Blob; readonly missing: string[] }> {
  return renewed(async () => {
    const response = await send(opsOperations.storyCard.path, 'POST', { piece });
    if (!response.ok) throw await refused(response);
    const missing = (response.headers.get('x-kalakar-missing') ?? '').split(',').filter(Boolean);
    return { pdf: await response.blob(), missing };
  });
}

/** What a person is told: the words, the code, and the reference to quote. */
export function problemOf(error: unknown): {
  readonly title: string;
  readonly code: string;
  readonly ref: string;
} {
  if (!(error instanceof RequestError)) {
    return { title: 'The console could not reach the hub’s server.', code: 'OPS.OFFLINE', ref: '' };
  }
  return {
    title: error.message,
    code: error.problem.code ?? `HTTP.${String(error.problem.status)}`,
    ref: error.correlationId ?? '',
  };
}
