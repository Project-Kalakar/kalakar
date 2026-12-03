import { isIP } from 'node:net';
import type { DatabaseConfig } from '@kalakar/db';
import type { S3ArchiveConfig } from '@kalakar/outbox';

/** Plan §B4.7: the databases of production. `kalakar_campaign` exists only in CI. */
export const DATABASES: readonly string[] = [
  'kalakar_vault',
  'kalakar_identity',
  'kalakar_ledger',
  'kalakar_payment',
  'kalakar_artisan',
  'kalakar_piece',
  'kalakar_provenance',
  'kalakar_logistics',
  'kalakar_hub',
  'kalakar_availability',
  'kalakar_order',
  'kalakar_corporate',
  'kalakar_audit',
  'kalakar_eng_order',
  'kalakar_eng_corporate',
  'kalakar_eng_pricing',
  'kalakar_eng_promise',
  'kalakar_eng_payout',
  'kalakar_eng_commission',
];

/** Its message names settings, never their values, so it can be shown. */
export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

type Env = Readonly<Record<string, string | undefined>>;

export interface HostConfig {
  readonly http: {
    readonly host: string;
    readonly port: number;
    /**
     * Addresses and ranges of our own reverse proxies (plan §B13). Only what they say of where a
     * request came from is believed; with none, the connection's own address is.
     */
    readonly trustedProxies?: readonly string[];
  };
  readonly database: (name: string, role: 'app' | 'migrator') => DatabaseConfig;
  readonly archive: S3ArchiveConfig;
  /** Development only. */
  readonly createArchiveBucket: boolean;
  readonly env: Env;
}

/** Reads the environment (`.env.example` lists every name). A missing one is named, all at once. */
export function readConfig(env: Env): HostConfig {
  const missing: string[] = [];
  const required = (name: string): string => {
    const value = env[name];
    if (value === undefined || value === '') missing.push(name);
    return value ?? '';
  };
  const port = (name: string, fallback: number): number => {
    const text = env[name] ?? '';
    const value = text === '' ? fallback : Number(text);
    if (!Number.isInteger(value) || value < 0 || value > 65_535) missing.push(`${name} (a port)`);
    return value;
  };
  const proxies = env['HOST_HTTP_TRUSTED_PROXIES'] ?? '';
  const trustedProxies = proxies === '' ? [] : proxies.split(',').map((part) => part.trim());
  if (!trustedProxies.every(isAddressOrRange)) {
    missing.push('HOST_HTTP_TRUSTED_PROXIES (addresses or ranges)');
  }
  const pg = { host: env['KLK_PG_HOST'] ?? '127.0.0.1', port: port('KLK_PG_PORT', 5433) };
  const roles = DATABASES.flatMap((name) => [`${name}_app`, `${name}_migrator`]);
  const passwords = new Map(roles.map((role) => [role, required(passwordVariable(role))]));
  const endpoint = env['ARCHIVE_ENDPOINT'];
  const config: HostConfig = {
    http: {
      host: env['HOST_HTTP_HOST'] ?? '127.0.0.1',
      port: port('HOST_HTTP_PORT', 3000),
      trustedProxies,
    },
    database(name, role) {
      const user = `${name}_${role}`;
      const password = passwords.get(user);
      if (password === undefined) throw new Error(`not a production database: ${name}`);
      return { ...pg, database: name, user, password };
    },
    archive: {
      bucket: required('ARCHIVE_BUCKET'),
      region: required('ARCHIVE_REGION'),
      ...(endpoint === undefined || endpoint === '' ? {} : { endpoint }),
      credentials: {
        accessKeyId: required('ARCHIVE_ACCESS_KEY_ID'),
        secretAccessKey: required('ARCHIVE_SECRET_ACCESS_KEY'),
      },
    },
    createArchiveBucket: env['ARCHIVE_CREATE_BUCKET'] === 'true',
    env,
  };
  if (missing.length > 0) throw new ConfigError(`missing settings: ${missing.join(', ')}`);
  return config;
}

function isAddressOrRange(text: string): boolean {
  const [address = '', bits, ...rest] = text.split('/');
  const family = isIP(address);
  if (family === 0 || rest.length > 0) return false;
  return (
    bits === undefined || (/^[0-9]{1,3}$/.test(bits) && Number(bits) <= (family === 4 ? 32 : 128))
  );
}

/** As `set-pg-passwords.sh` names them. */
export function passwordVariable(role: string): string {
  return `PGPW_${role.toUpperCase()}`;
}
