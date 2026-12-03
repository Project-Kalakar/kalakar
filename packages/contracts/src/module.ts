import type { Consumer, OutboxSource } from '@kalakar/outbox';
import type { Bff } from './bff.js';
import type { ContractRegistry, ContractResolver } from './registry.js';

/** One thing that must be working for the program to be ready. */
export interface HealthCheck {
  readonly name: string;
  /** Resolves when it works. An error's kind is reported, never its message. */
  readonly check: () => Promise<void>;
}

/** Work that runs on a schedule (plan §B9). Running one twice must be harmless. */
export interface Job {
  readonly name: string;
  readonly every: JobSchedule;
  readonly run: () => Promise<void>;
}

/** Either a fixed gap between runs, or once a day at an India wall-clock time. */
export type JobSchedule =
  | { readonly kind: 'interval'; readonly ms: number }
  | { readonly kind: 'daily'; readonly hour: number; readonly minute: number };

export interface ModuleContext {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly contracts: ContractResolver;
  /** Binds a contract this module provides. */
  readonly provide: ContractRegistry['bind'];
}

/** What a started module gives the host to run. */
export interface RunningModule {
  readonly outboxes?: readonly OutboxSource[];
  readonly consumers?: readonly Consumer[];
  readonly jobs?: readonly Job[];
  readonly health?: readonly HealthCheck[];
  readonly bffs?: readonly Bff[];
  readonly stop?: () => Promise<void>;
}

/**
 * A service or engine, as a host loads it. Each package exports one from its entry point; its own
 * `main.ts` can start the same module alone (plan §B1.5).
 */
export interface KalakarModule {
  /** The workspace folder, for example `services/identity`. */
  readonly folder: string;
  readonly start: (context: ModuleContext) => Promise<RunningModule>;
}
