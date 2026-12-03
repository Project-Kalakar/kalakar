import { MongoClient, WriteConcern, type ClientSession, type Db } from 'mongodb';

export interface MongoConfig {
  /** Connection URI of the service's `_app` user. */
  readonly uri: string;
  /** The service's own database, for example `kalakar_catalogue`. */
  readonly database: string;
  readonly maxPoolSize?: number;
}

/** A service's MongoDB: one client, its own database, nothing else's (plan §B1.2). */
export interface ServiceMongo {
  readonly db: Db;
  /**
   * Runs `work` in one transaction, so a change and its outbox documents commit together
   * (plan §B1.3). Every operation inside must be passed the session. The driver reruns `work`
   * from the start when the server asks it to, so `work` must have no effect outside MongoDB.
   */
  readonly transaction: <T>(work: (session: ClientSession) => Promise<T>) => Promise<T>;
  readonly close: () => Promise<void>;
}

export function createMongo(config: MongoConfig): ServiceMongo {
  const client = new MongoClient(config.uri, {
    maxPoolSize: config.maxPoolSize ?? 3,
    appName: config.database,
    serverSelectionTimeoutMS: 10_000,
    // An undefined field would be stored as null, which the closed shapes refuse or misread.
    ignoreUndefined: true,
    retryWrites: true,
    readConcern: { level: 'majority' },
    writeConcern: { w: 'majority' },
  });
  return {
    db: client.db(config.database),
    transaction: (work) =>
      client.withSession((session) =>
        session.withTransaction(() => work(session), {
          readConcern: { level: 'snapshot' },
          writeConcern: new WriteConcern('majority'),
          readPreference: 'primary',
        }),
      ),
    close: () => client.close(),
  };
}
