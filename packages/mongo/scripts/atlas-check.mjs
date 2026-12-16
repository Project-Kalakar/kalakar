// Checks each MongoDB connection in `.env` (Atlas, decision 0052) without printing it:
//   pnpm --filter @kalakar/mongo exec node scripts/atlas-check.mjs
// For every URI that is set: the server answers and its version; the service's database has the
// collections its schema creates, with validators, and the one its health check reads; and a
// multi-document transaction runs there. The transaction is aborted, so nothing is left behind.
import { MongoClient, WriteConcern } from 'mongodb';

// The repository's `.env`, wherever the command is run from.
process.loadEnvFile(new URL('../../../.env', import.meta.url));

const SERVICES = [
  { setting: 'MEDIA_MONGODB_URI', database: 'kalakar_media', health: 'invariant' },
  { setting: 'CATALOGUE_MONGODB_URI', database: 'kalakar_catalogue', health: 'locale' },
  { setting: 'NOTIFICATION_MONGODB_URI', database: 'kalakar_notification', health: 'invariant' },
  { setting: 'SEARCH_MONGODB_URI', database: 'kalakar_search', health: null },
];

/** @param {string} line */
const say = (line) => process.stdout.write(line + '\n');

/**
 * A driver message can quote the address, and so its password: only the error's name is shown.
 * @param {unknown} error
 */
const nameOf = (error) => {
  if (!(error instanceof Error)) return 'error';
  const code = 'code' in error ? error.code : undefined;
  return typeof code === 'string' || typeof code === 'number'
    ? `${error.name} ${String(code)}`
    : error.name;
};

let failed = 0;
for (const service of SERVICES) {
  const uri = process.env[service.setting]?.trim();
  if (!uri) {
    say(`${service.setting}: not set`);
    continue;
  }
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15_000 });
  try {
    await client.connect();
    const db = client.db(service.database);
    const info = await db.admin().command({ buildInfo: 1 });
    const version = typeof info['version'] === 'string' ? info['version'] : 'unknown';
    const collections = await db.listCollections({}, { nameOnly: false }).toArray();
    const validated = collections.filter((c) => 'validator' in (c.options ?? {}));
    const healthy = service.health === null || collections.some((c) => c.name === service.health);
    say(
      `${service.setting}: MongoDB ${version}; ${service.database} has ${String(collections.length)} ` +
        `collections, ${String(validated.length)} with validators` +
        (service.health === null ? '' : `; ${service.health} ${healthy ? 'present' : 'MISSING'}`),
    );
    if (!healthy) failed += 1;
    const session = client.startSession();
    try {
      session.startTransaction({
        readConcern: { level: 'snapshot' },
        writeConcern: new WriteConcern('majority'),
      });
      const scratch = db.collection('_atlas_check');
      await scratch.insertOne({ n: 1 }, { session });
      await scratch.insertOne({ n: 2 }, { session });
      const seen = await scratch.countDocuments({}, { session });
      await session.abortTransaction();
      const after = await scratch.countDocuments({});
      say(
        `  transaction: two inserts seen inside (${String(seen)}), none after the abort (${String(after)})`,
      );
      if (seen !== 2 || after !== 0) failed += 1;
    } finally {
      await session.endSession();
    }
  } catch (error) {
    failed += 1;
    say(`${service.setting}: refused (${nameOf(error)})`);
  } finally {
    await client.close();
  }
}
process.exitCode = failed === 0 ? 0 : 1;
