import type { DatabaseConfig } from './pool.js';

type Env = Readonly<Record<string, string | undefined>>;

/** The setting that holds a role's password, as `set-pg-passwords.sh` names it. */
export function passwordVariable(role: string): string {
  return `PGPW_${role.toUpperCase()}`;
}

/**
 * How a service connects to its own database. Its message names settings, never values.
 *
 * `KLK_PG_TRUST=true` is for throwaway test servers, whose roles have no passwords.
 */
export function databaseSettings(
  env: Env,
  database: string,
  role: 'app' | 'migrator' = 'app',
): DatabaseConfig {
  const user = `${database}_${role}`;
  const password = env[passwordVariable(user)];
  const port = Number(env['KLK_PG_PORT'] ?? '5433');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('KLK_PG_PORT');
  const base = { host: env['KLK_PG_HOST'] ?? '127.0.0.1', port, database, user };
  if (password !== undefined && password !== '') return { ...base, password };
  if (env['KLK_PG_TRUST'] === 'true') return base;
  throw new Error(`missing setting: ${passwordVariable(user)}`);
}
