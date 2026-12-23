import {
  ACCESS,
  ACCESS_TOKENS,
  RECOVERY_REPORT,
  type PartitionScan,
  DELIVERY_REPORT,
  type Bff,
  type ContractResolver,
  type HealthCheck,
  type Job,
  type KalakarModule,
} from '@kalakar/contracts';
import { createPool, type Pool } from '@kalakar/db';
import {
  Relay,
  s3Archive,
  type Consumer,
  type OutboxSource,
  type S3Archive,
} from '@kalakar/outbox';
import { authorise } from '@kalakar/permissions';
import { recoveryEvidence } from './recovery.js';
import { rateLimits, type GatewayOptions } from '@kalakar/svc-gateway';
import { DATABASES, type HostConfig } from './config.js';
import { deliveryMonitor } from './delivery.js';
import { describeHorizon, readHorizons, shortHorizons, type Horizon } from './horizon.js';
import { monthText } from './ist.js';
import { loadModules, type LoadedModules } from './loader.js';
import { errorFields, type Log } from './log.js';
import { MONTH_FUNCTIONS, ensureMonths, monthRunDue, targetMonth } from './partitions.js';
import { Scheduler } from './scheduler.js';

export interface HostOptions {
  readonly config: HostConfig;
  readonly modules: readonly KalakarModule[];
  readonly log: Log;
  readonly now?: () => Date;
}

const RELAY_INTERVAL_MS = 1_000;

/** The one program of the seed profile (decision D-47), without its HTTP server. */
export class Host {
  readonly #options: HostOptions;
  readonly #now: () => Date;
  #archive: S3Archive | undefined;
  #loaded: LoadedModules | undefined;
  #scheduler: Scheduler | undefined;
  #scan: PartitionScan | null = null;
  #bffs: Bff[] = [];
  #outboxes: readonly OutboxSource[] = [];

  constructor(options: HostOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => new Date());
  }

  /** Loads the modules and prepares the relay and the jobs. Nothing runs until `run`. */
  async load(): Promise<void> {
    const { config, modules, log } = this.#options;
    const archive = s3Archive(config.archive);
    this.#archive = archive;
    if (config.createArchiveBucket) await archive.createBucketIfMissing();
    const loaded = await loadModules(modules, config.env, log);
    this.#loaded = loaded;
    const running = loaded.modules.map((m) => m.running);
    const consumers: Consumer[] = running.flatMap((m) => m.consumers ?? []);
    this.#outboxes = running.flatMap((m) => m.outboxes ?? []);
    const delivery = deliveryMonitor(loaded.contracts, this.#outboxes, this.#now);
    loaded.contracts.bind(DELIVERY_REPORT, { read: delivery.read });
    this.#bffs = running.flatMap((m) => m.bffs ?? []).map(delivery.observe);
    loaded.contracts.bind(RECOVERY_REPORT, {
      read: async (caller) => {
        await authorise(loaded.contracts.resolve(ACCESS), {
          caller,
          permission: 'system.audit.view',
        });
        const at = this.#now();
        return {
          at: at.toISOString(),
          scan: this.#scan,
          evidence: await recoveryEvidence(config.env, at),
        };
      },
    });
    const relay = new Relay({
      sources: this.#outboxes,
      consumers,
      archive,
      onParked: ({ service, topic, eventType, aggregateId, severity, error }) => {
        log('alarm', 'event.parked', { service, topic, eventType, aggregateId, severity, error });
      },
      onSweepError: (service, error) => {
        log('error', 'relay.sweep_failed', { service, ...errorFields(error) });
      },
    });
    this.#scheduler = new Scheduler(
      [...this.#ownJobs(relay), ...running.flatMap((m) => m.jobs ?? [])],
      {
        now: this.#now,
        onError: (job, error) => {
          log('error', 'job.failed', { job, ...errorFields(error) });
        },
      },
    );
    log('info', 'host.loaded', { modules: loaded.modules.map((m) => m.folder) });
  }

  /** Seeds every module's database. A deployment step: nothing is loaded and nothing is served. */
  async seed(): Promise<void> {
    const { config, modules, log } = this.#options;
    const auditActions = modules.flatMap((module) => module.auditActions ?? []);
    for (const module of modules) {
      await module.seed?.({ env: config.env, auditActions });
      log('info', 'module.seeded', { module: module.folder });
    }
  }

  /** Starts the relay and the schedule, and looks at the partitions at once. */
  run(): void {
    const scheduler = this.#started();
    scheduler.start();
    void scheduler.runNow('month-partitions');
    void scheduler.runNow('partition-horizon');
  }

  /** Runs one job now and reports how it went. */
  async runJob(name: string): Promise<boolean> {
    return (await this.#started().runNow(name)).succeeded;
  }

  /** Adds the months that are due whatever the day: for a run by hand. */
  async addMonthsNow(): Promise<void> {
    await this.#addMonths();
  }

  /** What the gateway routes to. */
  gateway(): GatewayOptions {
    const { log } = this.#options;
    const verifier = this.#loaded?.contracts.find(ACCESS_TOKENS);
    return {
      limits: rateLimits(this.#options.config.env),
      // Without SVC-01 every token is refused.
      ...(verifier === undefined ? {} : { verifier }),
      bffs: this.#bffs,
      onError: (bff, correlationId, error) => {
        log('error', 'bff.failed', { bff, correlationId, ...errorFields(error) });
      },
    };
  }

  /** The contracts of the loaded modules, for a command run by hand. */
  contracts(): ContractResolver {
    if (this.#loaded === undefined) throw new Error('the host is not loaded');
    return { resolve: this.#loaded.contracts.resolve };
  }

  health(): HealthCheck[] {
    const archive = this.#archive;
    const scheduler = this.#scheduler;
    return [
      {
        name: 'archive',
        check: () => archive?.check() ?? Promise.reject(new Error('not loaded')),
      },
      {
        name: 'relay',
        check: () => {
          const relay = scheduler?.status().find(({ name }) => name === 'outbox-relay');
          const last = relay?.lastSucceeded?.getTime() ?? 0;
          // Sweeps are a second apart: a minute without one means it is stuck.
          const stuck = this.#now().getTime() - last > 60_000;
          return stuck ? Promise.reject(new Error('relay stuck')) : Promise.resolve();
        },
      },
      ...(this.#loaded?.modules.flatMap((m) => m.running.health ?? []) ?? []),
    ];
  }

  async stop(): Promise<void> {
    await this.#scheduler?.stop();
    await this.#loaded?.stop();
    this.#archive?.close();
  }

  #started(): Scheduler {
    if (this.#scheduler === undefined) throw new Error('the host is not loaded');
    return this.#scheduler;
  }

  #ownJobs(relay: Relay): Job[] {
    const { log } = this.#options;
    return [
      {
        name: 'outbox-relay',
        every: { kind: 'interval', ms: RELAY_INTERVAL_MS },
        run: () => relay.sweepAll(),
      },
      {
        name: 'outbox-purge',
        every: { kind: 'daily', hour: 3, minute: 0 },
        run: async () => {
          for (const outbox of this.#outboxes) {
            log('info', 'outbox.purged', {
              service: outbox.service,
              rows: await outbox.purgeSent(),
            });
          }
        },
      },
      {
        name: 'month-partitions',
        every: { kind: 'daily', hour: 3, minute: 15 },
        run: async () => {
          if (monthRunDue(this.#now())) await this.#addMonths();
        },
      },
      {
        name: 'partition-horizon',
        every: { kind: 'daily', hour: 3, minute: 30 },
        run: () => this.#checkHorizons(),
      },
    ];
  }

  /** One database failing must not stop the others: every failure is logged, then thrown. */
  async #addMonths(): Promise<void> {
    const { config, log } = this.#options;
    const failed: string[] = [];
    for (const spec of MONTH_FUNCTIONS) {
      try {
        const result = await withPool(config, spec.database, 'migrator', (pool) =>
          ensureMonths(pool, spec, targetMonth(this.#now())),
        );
        log('info', 'partitions.checked', {
          database: spec.database,
          function: spec.functionName,
          added: result.added.map(monthText),
          lastMonth: monthText(result.lastMonth),
        });
      } catch (error) {
        failed.push(spec.database);
        log('alarm', 'partitions.failed', {
          database: spec.database,
          function: spec.functionName,
          ...errorFields(error),
        });
      }
    }
    if (failed.length > 0) throw new Error('month functions failed');
  }

  async #checkHorizons(): Promise<void> {
    const { config, log } = this.#options;
    const horizons: Horizon[] = [];
    const unavailable: string[] = [];
    for (const database of DATABASES) {
      try {
        const rows = await withPool(config, database, 'app', (pool) =>
          readHorizons(database, pool),
        );
        if (rows.length === 0) unavailable.push(database);
        horizons.push(...rows);
      } catch {
        unavailable.push(database);
      }
    }
    const at = this.#now();
    const short = shortHorizons(horizons, at);
    this.#scan = {
      checkedAt: at.toISOString(),
      unavailable,
      tables: horizons.map((h) => ({
        database: h.database,
        table: h.table,
        lastMonth: h.lastMonth === null ? null : monthText(h.lastMonth),
        short: short.includes(h),
      })),
    };
    if (short.length > 0) log('alarm', 'partitions.short', { tables: short.map(describeHorizon) });
    if (unavailable.length > 0) {
      log('alarm', 'partitions.unavailable', { databases: unavailable });
      throw new Error('incomplete partition scan');
    }
    if (short.length === 0) log('info', 'partitions.long_enough', { tables: horizons.length });
  }
}

async function withPool<T>(
  config: HostConfig,
  database: string,
  role: 'app' | 'migrator',
  work: (pool: Pool) => Promise<T>,
): Promise<T> {
  const pool = createPool({ ...config.database(database, role), max: 1 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}
