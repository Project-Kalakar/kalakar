import type { Consumer, OutboxSource } from '@kalakar/outbox';
import type { Bff } from './bff.js';
import type { ContractRegistry, ContractResolver } from './registry.js';

/** One thing that must be working for the program to be ready. */
export interface HealthCheck {
  readonly name: string;
  /** Resolves when it works. An error's kind is reported, never its message. */
  readonly check: () => Promise<void>;
  /** This deployment left it out on purpose: shown as off, and nothing is checked. */
  readonly off?: true;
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
  /** In-memory business time for disposable tests only (0108). Never a deployment setting. */
  readonly testBusinessTime?: () => Date;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly contracts: ContractResolver;
  /** Binds a contract this module provides. */
  readonly provide: ContractRegistry['bind'];
  /** Something a person should look at, for the host's log: names and counts, never a value. */
  readonly alarm?: (event: string, fields: Readonly<Record<string, string | number>>) => void;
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

/** One kind of action a service audits: a row of DM-17's registry (T-17.01). */
export interface AuditAction {
  readonly entityType: string;
  readonly action: string;
  readonly serviceId: string;
  /** What this type's IDs look like, anchored with ^ and $. One form per entity type. */
  readonly entityIdPattern: string;
  readonly changeKind: 'create' | 'update' | 'delete' | 'command';
  readonly retentionClass: 'financial' | 'standard';
  readonly description: string;
}

/** What a deployment gives a module's seed step (DM-00 §20). */
export interface SeedContext {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Every loaded module's audited actions, for the registry in SVC-18. */
  readonly auditActions: readonly AuditAction[];
}

/**
 * A service or engine, as a host loads it. Each package exports one from its entry point; its own
 * `main.ts` can start the same module alone (plan §B1.5).
 */
export interface KalakarModule {
  /** The workspace folder, for example `services/identity`. */
  readonly folder: string;
  /** The actions its audit events name. Registered in SVC-18 when the deployment seeds. */
  readonly auditActions?: readonly AuditAction[];
  /**
   * Puts in place what must exist before the first request, insert-if-absent: running it again
   * changes nothing (DM-00 §20). A deployment step, never part of starting.
   */
  readonly seed?: (context: SeedContext) => Promise<void>;
  readonly start: (context: ModuleContext) => Promise<RunningModule>;
}
