import 'reflect-metadata';
import { NestApplicationContextOptions } from '@nestjs/common/interfaces/nest-application-context-options.interface.js';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ConfigError, readConfig, type HostConfig } from './config.js';
import { Host } from './host.js';
import { HTTP_OPTIONS, securityHeaders } from '@kalakar/svc-gateway';
import { firstAdmin } from '@kalakar/svc-identity';
import { HttpModule, trustProxies } from './http.js';
import { errorFields, framework, telemetry, writeLog } from './log.js';
import { MODULES } from './modules.js';

// The seed host.
//   node dist/main.js                    serve: HTTP, the relay, the jobs
//   node dist/main.js --add-months       add the partitions that are due, whatever the day, and exit
//   node dist/main.js --seed             put in place what must exist before the first request, and exit
//   node dist/main.js --first-admin      make the first SUPER_ADMIN, once: reads the email, full name and
//                                        a one-time password from standard input, a line each
//   node dist/main.js --run-job <name>   run one job once, and exit
const [flag, jobName] = process.argv.slice(2);

const newHost = (config: HostConfig): Host => new Host({ config, modules: MODULES, log: writeLog });

async function once(work: (host: Host) => Promise<boolean>): Promise<void> {
  const host = newHost(readConfig(process.env));
  await host.load();
  try {
    process.exitCode = (await work(host)) ? 0 : 1;
  } finally {
    await host.stop();
  }
}

/**
 * Standard input, so that nothing personal is on a command line or in a shell's history. What it
 * prints is shown once, to be scanned by an authenticator: it is not a log line.
 */
async function makeFirstAdmin(): Promise<void> {
  let text = '';
  for await (const chunk of process.stdin) text += String(chunk);
  const [email = '', fullName = '', password = ''] = text.split(/\r?\n/);
  const host = newHost(readConfig(process.env));
  await host.load();
  try {
    const { userRef, otpauthUri } = await firstAdmin(process.env, host.contracts(), {
      email,
      fullName,
      password,
    });
    process.stdout.write(`${userRef}\n${otpauthUri}\n`);
  } finally {
    await host.stop();
  }
}

async function serve(): Promise<void> {
  const config = readConfig(process.env);
  const host = newHost(config);
  await host.load();
  const app = await NestFactory.create<NestExpressApplication>(
    HttpModule.with({ gateway: host.gateway(), health: () => host.health() }),
    Object.assign(new NestApplicationContextOptions(), HTTP_OPTIONS, {
      logger: framework(telemetry.log),
    }),
  );
  app.use(telemetry.http);
  app.use(securityHeaders);
  app.disable('x-powered-by');
  trustProxies(app, config.http.trustedProxies);
  await app.listen(config.http.port, config.http.host);
  host.run();
  const flush = telemetry.start();
  writeLog('info', 'host.listening', { host: config.http.host, port: config.http.port });

  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    writeLog('info', 'host.stopping', { signal });
    // Stop taking requests first, then let the running sweep and jobs finish.
    app
      .close()
      .then(() => host.stop())
      .then(
        () => {
          flush();
          process.stdout.write('', () => process.exit(0));
        },
        (error: unknown) => {
          writeLog('error', 'host.stop_failed', errorFields(error));
          flush();
          process.stdout.write('', () => process.exit(1));
        },
      );
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

try {
  if (flag === undefined) await serve();
  else if (flag === '--seed') await newHost(readConfig(process.env)).seed();
  else if (flag === '--first-admin') await makeFirstAdmin();
  else if (flag === '--add-months') {
    await once(async (host) => {
      await host.addMonthsNow();
      return true;
    });
  } else if (flag === '--run-job' && jobName !== undefined) {
    await once((host) => host.runJob(jobName));
  } else throw new Error(`unknown arguments: ${process.argv.slice(2).join(' ')}`);
} catch (error) {
  // A module that did not start is named, with the code of what stopped it: never its message.
  const cause = error instanceof Error ? error.cause : undefined;
  const started =
    error instanceof Error
      ? /^((?:services|engines)[/][a-z-]+) failed to start$/.exec(error.message)?.[1]
      : undefined;
  const why = cause === undefined ? {} : errorFields(cause);
  writeLog('error', 'host.failed', {
    ...errorFields(error),
    ...(started === undefined ? {} : { module: started }),
    ...('code' in why ? { causeCode: why['code'] ?? null } : {}),
    ...('error' in why ? { cause: why['error'] ?? null } : {}),
    ...(error instanceof ConfigError ? { detail: error.message } : {}),
  });
  process.exitCode = 1;
}
