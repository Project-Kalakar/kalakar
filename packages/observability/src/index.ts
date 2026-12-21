import { redact } from '@kalakar/privacy';

export type Level = 'info' | 'error' | 'alarm';
/** Codes, names and counts only. Personal data is never logged (plan §B1.8). */
export type Fields = Readonly<Record<string, string | number | boolean | null | readonly string[]>>;
export type Log = (level: Level, event: string, fields?: Fields) => void;

/** The line itself. The redactor runs on every one (plan §B11). */
export function logLine(level: Level, event: string, fields: Fields, at = new Date()): string {
  return JSON.stringify(redact({ ...fields, at: at.toISOString(), level, event }));
}

/** What may be logged of an error: its kind and codes, never its message. */
export function errorFields(error: unknown): Fields {
  if (!(error instanceof Error)) return { error: 'unknown' };
  const code = (error as { code?: unknown }).code;
  return {
    error: /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name) ? error.name : 'Error',
    ...(typeof code === 'string' && /^[A-Za-z0-9_.]{1,60}$/.test(code) ? { code } : {}),
  };
}

/** Fixed dimensions only. Never use the path, address, error text or request ID as a label. */
function counters() {
  return {
    http2xx: 0,
    http3xx: 0,
    http4xx: 0,
    http5xx: 0,
    aborted: 0,
    totalMs: 0,
    longestMs: 0,
    errors: 0,
    alarms: 0,
  };
}

function group(event: string): string {
  switch (event) {
    case 'job.failed':
    case 'relay.sweep_failed':
    case 'event.parked':
    case 'bff.failed':
    case 'http.failed':
    case 'framework.failed':
    case 'partitions.failed':
      return event;
    default:
      return 'other';
  }
}

interface ResponseLifecycle {
  readonly statusCode: number;
  once(event: 'finish' | 'close', handler: () => void): unknown;
}

/** One instance per process. Report interval counts and first/last occurrence of each issue. */
export class Telemetry {
  readonly #write: (line: string) => void;
  readonly #clock: () => number;
  readonly #issues = new Map<string, { count: number; firstAt: string; lastAt: string }>();
  #counts = counters();
  #active = 0;
  #start: number;

  constructor(write: (line: string) => void, clock = () => performance.now()) {
    this.#write = write;
    this.#clock = clock;
    this.#start = clock();
  }

  readonly log: Log = (level, event, fields = {}) => {
    const now = new Date();
    this.#write(logLine(level, event, fields, now));
    if (level === 'info') return;
    if (level === 'alarm') this.#counts.alarms++;
    else this.#counts.errors++;
    const key = level + '/' + group(event);
    const at = now.toISOString();
    const previous = this.#issues.get(key);
    this.#issues.set(key, {
      count: (previous?.count ?? 0) + 1,
      firstAt: previous?.firstAt ?? at,
      lastAt: at,
    });
  };

  /** Express emits close on normal completion too. A disconnect has no final status. */
  readonly http = (_request: unknown, response: ResponseLifecycle, next: () => void): void => {
    const started = this.#clock();
    this.#active++;
    let ended = false;
    const complete = (sent: boolean): void => {
      if (ended) return;
      ended = true;
      this.#active--;
      const counts = this.#counts;
      if (!sent) {
        counts.aborted++;
        return;
      }
      const ms = Math.round(this.#clock() - started);
      counts.totalMs += ms;
      counts.longestMs = Math.max(counts.longestMs, ms);
      const status = response.statusCode;
      if (status >= 500) {
        counts.http5xx++;
        this.log('error', 'http.failed', { status });
      } else if (status >= 400) counts.http4xx++;
      else if (status >= 300) counts.http3xx++;
      else counts.http2xx++;
    };
    response.once('finish', () => {
      complete(true);
    });
    response.once('close', () => {
      complete(false);
    });
    next();
  };

  report(): void {
    const end = this.#clock();
    this.log('info', 'host.metrics', {
      windowMs: Math.round(end - this.#start),
      active: this.#active,
      ...this.#counts,
    });
    for (const [group, issue] of this.#issues) {
      this.log('info', 'host.issue', { group, ...issue });
    }
    this.#start = end;
    this.#counts = counters();
    this.#issues.clear();
  }

  /** Flush the last partial interval on graceful shutdown. */
  start(): () => void {
    const timer = setInterval(() => {
      this.report();
    }, 60_000);
    timer.unref();
    return () => {
      clearInterval(timer);
      this.report();
    };
  }
}
