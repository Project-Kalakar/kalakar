import type { HealthCheck } from '@kalakar/contracts';

export interface HealthReport {
  readonly status: 'ok' | 'failing';
  /** `ok`, `off`, `timeout`, or the kind of error. */
  readonly checks: Readonly<Record<string, string>>;
}

const TIMEOUT_MS = 5_000;

/** Runs every check at once. A check that hangs is a failing check. */
export async function checkHealth(
  checks: readonly HealthCheck[],
  timeoutMs = TIMEOUT_MS,
): Promise<HealthReport> {
  const results = await Promise.all(
    checks.map(
      async ({ name, check, off }) =>
        [name, off === true ? 'off' : await outcome(check, timeoutMs)] as const,
    ),
  );
  return {
    status: results.every(([, result]) => result === 'ok' || result === 'off') ? 'ok' : 'failing',
    checks: Object.fromEntries(results),
  };
}

async function outcome(check: () => Promise<void>, timeoutMs: number): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(() => {
      resolve('timeout');
    }, timeoutMs);
  });
  // The kind of error only: a message can carry a host name, a user or a value.
  const result = Promise.resolve()
    .then(check)
    .then(
      () => 'ok',
      (error: unknown) => (error instanceof Error ? error.name : 'error'),
    );
  try {
    return await Promise.race([result, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
