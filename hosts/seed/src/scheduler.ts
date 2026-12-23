import type { Job } from '@kalakar/contracts';
import { nextDaily } from './ist.js';

export interface JobStatus {
  readonly name: string;
  readonly running: boolean;
  readonly runs: number;
  readonly failures: number;
  readonly lastStarted: Date | null;
  readonly lastSucceeded: Date | null;
}

export interface SchedulerOptions {
  readonly onError?: (job: string, error: unknown) => void;
  readonly now?: () => Date;
}

interface Entry {
  readonly job: Job;
  timer: NodeJS.Timeout | undefined;
  current: Promise<boolean> | undefined;
  runs: number;
  failures: number;
  lastStarted: Date | null;
  lastSucceeded: Date | null;
}

// setTimeout treats anything longer as 1 ms.
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Runs the host's jobs. A job never overlaps itself: the next run is planned when one ends. A
 * failure is reported and the job goes on at its next time; jobs are written so that running one
 * twice, or late, is harmless.
 */
export class Scheduler {
  readonly #entries = new Map<string, Entry>();
  readonly #now: () => Date;
  readonly #onError: (job: string, error: unknown) => void;
  #stopped = true;

  constructor(jobs: readonly Job[], options: SchedulerOptions = {}) {
    this.#now = options.now ?? (() => new Date());
    this.#onError = options.onError ?? (() => undefined);
    for (const job of jobs) {
      if (this.#entries.has(job.name)) throw new Error(`two jobs named ${job.name}`);
      this.#entries.set(job.name, {
        job,
        timer: undefined,
        current: undefined,
        runs: 0,
        failures: 0,
        lastStarted: null,
        lastSucceeded: null,
      });
    }
  }

  start(): void {
    if (!this.#stopped) return;
    this.#stopped = false;
    for (const entry of this.#entries.values()) this.#plan(entry);
  }

  /** Plans nothing more, and waits for the jobs that are running. */
  async stop(): Promise<void> {
    this.#stopped = true;
    const running: Promise<boolean>[] = [];
    for (const entry of this.#entries.values()) {
      clearTimeout(entry.timer);
      if (entry.current !== undefined) running.push(entry.current);
    }
    await Promise.all(running);
  }

  /** Runs one job now, or joins the run in progress. A failure is reported, not thrown. */
  async runNow(name: string): Promise<JobStatus & { succeeded: boolean }> {
    const entry = this.#entries.get(name);
    if (entry === undefined) throw new Error(`no job named ${name}`);
    const succeeded = await this.#run(entry);
    return { ...statusOf(entry), succeeded };
  }

  status(): JobStatus[] {
    return [...this.#entries.values()].map(statusOf);
  }

  #plan(entry: Entry): void {
    if (this.#stopped) return;
    const now = this.#now();
    const { every } = entry.job;
    const wait =
      every.kind === 'interval'
        ? every.ms
        : nextDaily(now, every.hour, every.minute).getTime() - now.getTime();
    entry.timer = setTimeout(
      () => {
        void this.#run(entry).then(() => {
          this.#plan(entry);
        });
      },
      Math.min(wait, MAX_TIMER_MS),
    );
  }

  #run(entry: Entry): Promise<boolean> {
    entry.current ??= this.#once(entry).finally(() => {
      entry.current = undefined;
    });
    return entry.current;
  }

  async #once(entry: Entry): Promise<boolean> {
    entry.runs += 1;
    entry.lastStarted = this.#now();
    try {
      await entry.job.run();
      entry.lastSucceeded = this.#now();
      return true;
    } catch (error) {
      entry.failures += 1;
      this.#onError(entry.job.name, error);
      return false;
    }
  }
}

function statusOf(entry: Entry): JobStatus {
  const { job, current, runs, failures, lastStarted, lastSucceeded } = entry;
  return {
    name: job.name,
    running: current !== undefined,
    runs,
    failures,
    lastStarted,
    lastSucceeded,
  };
}
