import { randomBytes } from 'node:crypto';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { MONGO_IMAGE, MONGO_SCHEMA_SHELL_IMAGE } from './images.js';
import { REPO_ROOT } from './repo.js';

const PORT = 27018;
const READY = 'KLK_READY';

/** The MongoDB data models, with the users each schema creates. */
export const MONGO_MODELS = {
  'DM-10': {
    schema: 'services/catalogue/src/infrastructure/migrations/0001_dm-10_schema.js',
    passwordVariables: { migrator: 'KLK_MIGRATOR_PW', app: 'KLK_APP_PW' },
  },
  'DM-15': {
    schema: 'services/media/src/infrastructure/migrations/0001_dm-15_schema.js',
    passwordVariables: { migrator: 'MIGRATOR_PW', app: 'APP_PW' },
  },
  // DM-16 fixes its users' passwords in the schema; they are changed once it is applied.
  'DM-16': {
    schema: 'services/notification/src/infrastructure/migrations/0001_dm-16_schema.js',
    passwordVariables: null,
  },
} as const;

export type MongoModel = keyof typeof MONGO_MODELS;

export interface TestMongo {
  readonly rootUri: string;
  /** The URI of a data model's `_app` user, for example `('DM-10', 'kalakar_catalogue')`. */
  readonly appUri: (model: MongoModel, database: string) => string;
  readonly stop: () => Promise<void>;
}

/**
 * A throwaway MongoDB 8.0 replica set of one with the schemas applied by the 4.4 legacy shell,
 * as `infra/scripts/bootstrap-mongo.sh` does it (decision 0004). Never mongosh.
 */
export async function startMongo(
  models: readonly MongoModel[],
  options: { readonly notificationVersion?: '1.2' | '1.3' } = {},
): Promise<TestMongo> {
  const server = await new GenericContainer(MONGO_IMAGE)
    .withEnvironment({ MONGO_INITDB_ROOT_USERNAME: 'root', MONGO_INITDB_ROOT_PASSWORD: 'rootpw' })
    .withEntrypoint(['bash', '-c'])
    .withCommand([
      [
        'set -e',
        'head -c 756 /dev/urandom | base64 -w0 > /etc/klk-keyfile',
        'chmod 400 /etc/klk-keyfile',
        'chown mongodb:mongodb /etc/klk-keyfile',
        `exec docker-entrypoint.sh mongod --replSet rs0 --keyFile /etc/klk-keyfile --port ${PORT.toString()} --bind_ip_all`,
      ].join('\n'),
    ])
    .withTmpFs({ '/data/db': 'rw', '/data/configdb': 'rw' })
    .withExposedPorts(PORT)
    // First the image's own setup server (user creation), then the real one.
    .withWaitStrategy(Wait.forLogMessage(/Waiting for connections/, 2))
    .withStartupTimeout(180_000)
    .start();
  const passwords = new Map<MongoModel, { migrator: string; app: string }>();
  try {
    await shell(server, '--nodb', [
      `var d; for (var i = 0; ; i++) { try { d = connect('127.0.0.1:${PORT.toString()}/admin'); if (d.auth('root','rootpw')) break; } catch (e) {} if (i > 60) throw 'no login'; sleep(500); }`,
      "var s = d.adminCommand({ replSetGetStatus: 1 }); if (s.code === 94) { var r = d.adminCommand({ replSetInitiate: { _id: 'rs0', members: [{ _id: 0, host: '127.0.0.1:27018' }] } }); if (!r.ok) throw tojson(r); }",
      'var n = 0; while (!d.isMaster().ismaster) { if (++n > 120) throw "no PRIMARY"; sleep(500); }',
      `print('${READY}')`,
    ]);
    for (const model of models) {
      const { schema, passwordVariables } = MONGO_MODELS[model];
      const own = { migrator: token(), app: token() };
      passwords.set(model, own);
      const variables =
        passwordVariables === null
          ? ''
          : `var ${passwordVariables.migrator}='${own.migrator}', ${passwordVariables.app}='${own.app}';`;
      const files =
        model === 'DM-15'
          ? schema + ' services/media/src/infrastructure/migrations/0002_dm-15_migration_v1_2.js'
          : schema;
      await shell(server, files, [variables], true);
      if (passwordVariables === null) {
        // The schema's own passwords are in the repository: each user gets this container's.
        const users = ['notification', 'support'].flatMap((svc) => [
          `admin.changeUserPassword('kalakar_${svc}_migrator', '${own.migrator}');`,
          `admin.changeUserPassword('kalakar_${svc}_app', '${own.app}');`,
        ]);
        await shell(server, '', ["var admin = db.getSiblingDB('admin');", ...users], true);
        // A compatibility test needs the delivered schema without its 1.3 upgrade.
        if (model === 'DM-16' && options.notificationVersion !== '1.2') {
          await shell(
            server,
            'services/notification/src/infrastructure/migrations/0002_dm-16_migration_v1_3.js',
            [`var MIGRATOR_PW='${own.migrator}';`],
            true,
          );
        }
      }
    }
  } catch (error) {
    await server.stop();
    throw error;
  }

  const address = `${server.getHost()}:${server.getMappedPort(PORT).toString()}`;
  const uri = (user: string, password: string) =>
    `mongodb://${user}:${password}@${address}/?authSource=admin&directConnection=true`;
  return {
    rootUri: uri('root', 'rootpw'),
    appUri(model, database) {
      const own = passwords.get(model);
      if (own === undefined) throw new Error(`${model} was not applied`);
      return uri(`${database}_app`, own.app);
    },
    async stop() {
      await server.stop();
    },
  };
}

/** Runs the 4.4 legacy shell beside the server. Its output must end with the READY line. */
async function shell(
  server: StartedTestContainer,
  file: string,
  evals: readonly string[],
  asRoot = false,
): Promise<void> {
  const login = asRoot
    ? `--port ${PORT.toString()} -u root -p rootpw --authenticationDatabase admin admin`
    : '';
  const script = evals.filter((e) => e !== '').join(' ');
  const evalArgument = script === '' ? '' : '--eval "$KLK_EVAL"';
  const command = `mongo --quiet ${login} ${evalArgument} ${file} && echo ${READY} || echo KLK_FAILED`;
  const lines: string[] = [];
  const container = await new GenericContainer(MONGO_SCHEMA_SHELL_IMAGE)
    .withTmpFs({ '/data/db': 'rw', '/data/configdb': 'rw' })
    .withNetworkMode(`container:${server.getId()}`)
    .withBindMounts([{ source: REPO_ROOT, target: '/repo', mode: 'ro' }])
    .withWorkingDir('/repo')
    .withEnvironment({ KLK_EVAL: script })
    .withEntrypoint(['bash', '-c'])
    .withCommand([`${command}; sleep 2`])
    .withLogConsumer((stream) => {
      stream.on('data', (chunk: unknown) => lines.push(String(chunk)));
    })
    .withWaitStrategy(Wait.forLogMessage(/KLK_READY|KLK_FAILED/))
    .withStartupTimeout(180_000)
    .start();
  const output = lines.join('');
  await container.stop();
  if (output.includes('KLK_FAILED')) {
    throw new Error(`mongo shell failed:\n${output.split('\n').slice(-20).join('\n')}`);
  }
}

function token(): string {
  return randomBytes(12).toString('hex');
}
