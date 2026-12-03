import pg from 'pg';

export interface DatabaseConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  /** The service's `_app` role: it holds exactly the grants the schema gives (plan §B4.6). */
  readonly user: string;
  readonly password?: string;
  /** Connections, 2 or 3 per service (plan §B4.6). */
  readonly max?: number;
  readonly onIdleError?: (error: Error) => void;
}

const INT8: number = pg.types.builtins.INT8;
const DATE: number = pg.types.builtins.DATE;

/**
 * A service's pool. One database per service: nothing here can reach another's (plan §B1.2).
 *
 * `bigint` columns arrive as `bigint` (money is never a float), and `date` columns as
 * `YYYY-MM-DD` text: a calendar date read as an instant is moved by the machine's time zone.
 */
export function createPool(config: DatabaseConfig): pg.Pool {
  const pool = new pg.Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    ...(config.password === undefined ? {} : { password: config.password }),
    max: config.max ?? 3,
    connectionTimeoutMillis: 10_000,
    application_name: config.user,
    // Business logic converts to India time itself; the session never does.
    options: '-c timezone=UTC',
    types: {
      getTypeParser(oid: number, format?: 'text' | 'binary'): (text: string) => unknown {
        if (format !== 'binary') {
          if (oid === INT8) return (text) => BigInt(text);
          if (oid === DATE) return (text) => text;
        }
        return builtinParser(oid, format);
      },
    },
  });
  // Without a listener, an idle connection's error would end the process.
  pool.on('error', config.onIdleError ?? (() => undefined));
  return pool;
}

// pg's own parser, for every other type. Its signature wants an enum of the built-in types only.
const builtinParser = pg.types.getTypeParser.bind(pg.types) as (
  oid: number,
  format?: 'text' | 'binary',
) => (text: string) => unknown;
