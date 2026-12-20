import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import pg from 'pg';
import { POSTGRES_IMAGE } from './images.js';
import { REPO_ROOT } from './repo.js';

const PORT = 5433;

/** The PostgreSQL data models, as `bootstrap-pg.sh --only` names them. */
export type PostgresModel =
  | 'DM-01'
  | 'DM-02'
  | 'DM-03'
  | 'DM-04'
  | 'DM-05'
  | 'DM-06'
  | 'DM-07'
  | 'DM-08'
  | 'DM-09'
  | 'DM-11'
  | 'DM-12'
  | 'DM-13'
  | 'DM-14'
  | 'DM-17'
  | 'DM-18';

export interface PostgresConnection {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
}

export interface TestPostgres {
  /** How a role connects to a database, for example `('kalakar_vault', 'kalakar_vault_app')`. */
  readonly connection: (database: string, user: string) => PostgresConnection;
  /** Runs SQL as the superuser: fixtures and inspection only, never what the code under test does. */
  readonly asSuperuser: (
    database: string,
    sql: string,
    params?: readonly unknown[],
  ) => Promise<Record<string, unknown>[]>;
  readonly stop: () => Promise<void>;
}

/**
 * A throwaway PostgreSQL 16.16 server whose databases are made by `infra/scripts/bootstrap-pg.sh`
 * itself, so they are exactly what plan §B4 says: the schemas unmodified, the roles and grants
 * as shipped.
 *
 * Roles connect without a password, as the data-model suites need; the port is on this machine
 * only. Pass `'all'` for every database of plan §B4.7.
 */
export async function startPostgres(
  models: readonly PostgresModel[] | 'all',
): Promise<TestPostgres> {
  const container = await new GenericContainer(POSTGRES_IMAGE)
    .withEnvironment({ POSTGRES_HOST_AUTH_METHOD: 'trust' })
    .withCommand([
      'postgres',
      '-c',
      `port=${PORT.toString()}`,
      '-c',
      'unix_socket_directories=/tmp,/var/run/postgresql',
    ])
    .withTmpFs({ '/var/lib/postgresql/data': 'rw' })
    .withBindMounts([{ source: REPO_ROOT, target: '/repo', mode: 'ro' }])
    .withExposedPorts({ container: PORT, host: 0 })
    // The image's first-run setup starts a temporary server, so the message comes twice.
    .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
    .withStartupTimeout(120_000)
    .start();
  try {
    const runs = models === 'all' ? [[]] : models.map((model) => ['--only', model]);
    for (const args of runs) await bootstrap(container, args);
  } catch (error) {
    await container.stop();
    throw error;
  }

  const connection = (database: string, user: string): PostgresConnection => ({
    host: container.getHost(),
    port: container.getMappedPort(PORT),
    database,
    user,
  });
  const superusers = new Map<string, pg.Pool>();
  return {
    connection,
    async asSuperuser(database, sql, params = []) {
      let pool = superusers.get(database);
      if (pool === undefined) {
        pool = new pg.Pool({ ...connection(database, 'postgres'), max: 2 });
        pool.on('error', () => undefined); // the server is stopped under idle connections
        superusers.set(database, pool);
      }
      const result = await pool.query<Record<string, unknown>>(sql, [...params]);
      return result.rows;
    },
    async stop() {
      try {
        await Promise.all([...superusers.values()].map((pool) => pool.end()));
      } finally {
        await container.stop();
      }
    },
  };
}

async function bootstrap(container: StartedTestContainer, args: readonly string[]): Promise<void> {
  const result = await container.exec(['bash', '/repo/infra/scripts/bootstrap-pg.sh', ...args], {
    env: { PGHOST: '/tmp', PGPORT: PORT.toString(), PGUSER: 'postgres' },
  });
  if (result.exitCode !== 0) {
    throw new Error(`bootstrap-pg.sh ${args.join(' ')} failed:\n${result.output}`);
  }
}
