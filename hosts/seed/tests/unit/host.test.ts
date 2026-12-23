import 'reflect-metadata';
import { existsSync, readdirSync } from 'node:fs';
import { describe, expect, it, jest } from '@jest/globals';
import { contract, type Bff, type KalakarModule, type RunningModule } from '@kalakar/contracts';
import { rateLimits } from '@kalakar/svc-gateway';
import { REPO_ROOT } from '@kalakar/testing';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import supertest from 'supertest';
import { passwordVariable } from '../../src/config.js';
import { checkHealth } from '../../src/health.js';
import { HttpModule, trustProxies } from '../../src/http.js';
import { describeHorizon, shortHorizons, upperBound } from '../../src/horizon.js';
import { DATABASES, MODULES, readConfig } from '../../src/index.js';
import {
  daysToMonthEnd,
  firstDay,
  monthOf,
  monthStart,
  monthText,
  nextDaily,
} from '../../src/ist.js';
import { loadModules } from '../../src/loader.js';
import { errorFields, logLine } from '../../src/log.js';
import { monthRunDue, targetMonth } from '../../src/partitions.js';
import { Scheduler } from '../../src/scheduler.js';

const at = (text: string) => new Date(text);

describe('India time', () => {
  it('changes month at 18:30 UTC', () => {
    expect(monthText(monthOf(at('2026-12-31T18:29:59.999Z')))).toBe('2026-12');
    expect(monthText(monthOf(at('2026-12-31T18:30:00Z')))).toBe('2027-01');
    expect(monthStart(monthOf(at('2027-01-15T00:00:00Z')))).toEqual(at('2026-12-31T18:30:00Z'));
    expect(firstDay(monthOf(at('2027-01-15T00:00:00Z')))).toBe('2027-01-01');
  });

  it('counts days to the month end', () => {
    expect(daysToMonthEnd(at('2026-12-31T00:00:00Z'))).toBe(0);
    expect(daysToMonthEnd(at('2026-12-31T18:30:00Z'))).toBe(30);
    expect(daysToMonthEnd(at('2028-02-19T00:00:00Z'))).toBe(10);
  });

  it('plans a daily time in India', () => {
    expect(nextDaily(at('2026-12-03T21:00:00Z'), 3, 0)).toEqual(at('2026-12-03T21:30:00Z'));
    expect(nextDaily(at('2026-12-03T21:30:00Z'), 3, 0)).toEqual(at('2026-12-04T21:30:00Z'));
  });
});

describe('the monthly partition run (plan §B9)', () => {
  it.each([
    ['2026-12-21T12:00:00Z', true], // ten days before the 31st
    ['2026-12-20T12:00:00Z', false],
    ['2026-12-31T12:00:00Z', true],
    ['2026-12-31T19:00:00Z', false], // already January in India
    ['2027-02-18T12:00:00Z', true], // February ends on the 28th
    ['2027-02-17T12:00:00Z', false],
  ])('at %s is due: %p', (now, due) => {
    expect(monthRunDue(at(now))).toBe(due);
  });

  it('adds the month after next', () => {
    expect(monthText(targetMonth(at('2026-12-21T12:00:00Z')))).toBe('2027-02');
    expect(monthText(targetMonth(at('2026-11-21T12:00:00Z')))).toBe('2027-01');
  });
});

describe('the partition horizon (plan §B9)', () => {
  const ending = (text: string) => [
    { database: 'kalakar_x', table: 'processed_event', lastMonth: monthOf(at(text)) },
  ];

  it('raises partitions that end in December 2027 from 1 September 2027, India time', () => {
    const december = ending('2027-12-15T00:00:00Z');
    expect(shortHorizons(december, at('2027-08-31T18:29:59.999Z'))).toEqual([]);
    expect(shortHorizons(december, at('2027-08-31T18:30:00Z'))).toEqual(december);
    expect(shortHorizons(december, at('2028-05-01T00:00:00Z'))).toEqual(december);
    expect(shortHorizons(december, at('2026-12-03T00:00:00Z'))).toEqual([]);
  });

  it('stops raising a table once its months are extended', () => {
    expect(shortHorizons(ending('2028-06-15T00:00:00Z'), at('2027-10-01T00:00:00Z'))).toEqual([]);
  });

  it('raises a table with no partition at all', () => {
    const none = [{ database: 'kalakar_x', table: 't', lastMonth: null }];
    expect(shortHorizons(none, at('2026-12-03T00:00:00Z'))).toEqual(none);
    expect(none.map(describeHorizon)).toEqual(['kalakar_x.t has no partition']);
  });

  it('reads both kinds of bound', () => {
    const end = at('2027-12-31T18:30:00Z');
    expect(
      upperBound(
        "FOR VALUES FROM ('01a98569-bc40-0000-0000-000000000000') TO ('01aa250e-e040-0000-0000-000000000000')",
      ),
    ).toEqual(end);
    expect(
      upperBound("FOR VALUES FROM ('2027-11-30 18:30:00+00') TO ('2027-12-31 18:30:00+00')"),
    ).toEqual(end);
    expect(
      upperBound("FOR VALUES FROM ('2027-12-01 00:00:00+05:30') TO ('2028-01-01 00:00:00+05:30')"),
    ).toEqual(end);
    expect(upperBound('DEFAULT')).toBeNull();
  });

  it.each([
    "FOR VALUES IN ('a')",
    "FOR VALUES FROM ('a') TO (MAXVALUE)",
    "FOR VALUES FROM ('a') TO ('b')",
  ])('stops at a bound it does not understand: %s', (expression) => {
    expect(() => upperBound(expression)).toThrow('not understood');
  });
});

describe('the module list', () => {
  it('has every service and engine folder that has code, and no other', () => {
    const folders = ['services', 'engines'].flatMap((kind) =>
      readdirSync(`${REPO_ROOT}/${kind}`, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${kind}/${entry.name}`),
    );
    const built = folders
      .filter((folder) => existsSync(`${REPO_ROOT}/${folder}/package.json`))
      .filter((folder) => folder !== 'services/gateway'); // the host's HTTP edge
    expect(MODULES.map(({ folder }) => folder).sort()).toEqual(built.sort());
  });
});

describe('loadModules', () => {
  const module = (
    folder: string,
    log: string[],
    start: KalakarModule['start'] = () => Promise.resolve({}),
  ): KalakarModule => ({
    folder,
    async start(context) {
      const running: RunningModule = await start(context);
      log.push(`start ${folder}`);
      return {
        ...running,
        stop: () => {
          log.push(`stop ${folder}`);
          return Promise.resolve();
        },
      };
    },
  });
  const token = contract<() => string>('synthetic.word');

  it('lets a module use a contract that one started later provides', async () => {
    let use: (() => string) | undefined;
    const loaded = await loadModules(
      [
        module('services/a', [], ({ contracts }) => {
          use = () => contracts.resolve(token)();
          return Promise.resolve({});
        }),
        module('services/b', [], ({ provide }) => {
          provide(token, () => 'hello');
          return Promise.resolve({});
        }),
      ],
      {},
    );
    expect(use?.()).toBe('hello');
    await loaded.stop();
  });

  it('puts what a module raises into the host’s log, with whose it is', async () => {
    const said: unknown[] = [];
    const loaded = await loadModules(
      [
        module('services/a', [], ({ alarm }) => {
          alarm?.('synthetic.thing', { count: 2 });
          return Promise.resolve({});
        }),
      ],
      {},
      (level, event, fields) => said.push([level, event, fields]),
    );
    expect(said).toEqual([['alarm', 'synthetic.thing', { count: 2, module: 'services/a' }]]);
    await loaded.stop();
  });

  it('stops in reverse order', async () => {
    const log: string[] = [];
    await (await loadModules([module('services/a', log), module('services/b', log)], {})).stop();
    expect(log).toEqual([
      'start services/a',
      'start services/b',
      'stop services/b',
      'stop services/a',
    ]);
  });

  it('stops what it started when one fails, and names it', async () => {
    const log: string[] = [];
    const fails = module('services/b', log, () => Promise.reject(new Error('x')));
    await expect(loadModules([module('services/a', log), fails], {})).rejects.toThrow(
      'services/b failed to start',
    );
    expect(log).toEqual(['start services/a', 'stop services/a']);
  });

  it('stops the rest when one fails to stop', async () => {
    const log: string[] = [];
    const bad: KalakarModule = {
      folder: 'services/b',
      start: () => Promise.resolve({ stop: () => Promise.reject(new Error('x')) }),
    };
    const loaded = await loadModules([module('services/a', log), bad], {});
    await expect(loaded.stop()).rejects.toThrow('failed to stop');
    expect(log).toContain('stop services/a');
  });

  it('refuses a module listed twice', async () => {
    const a = module('services/a', []);
    await expect(loadModules([a, a], {})).rejects.toThrow('listed twice');
  });
});

describe('Scheduler', () => {
  it('runs at the interval, never overlaps itself, and survives a failure', async () => {
    jest.useFakeTimers();
    try {
      let active = 0;
      let most = 0;
      let runs = 0;
      const errors: string[] = [];
      const scheduler = new Scheduler(
        [
          {
            name: 'slow',
            every: { kind: 'interval', ms: 100 },
            run: async () => {
              runs += 1;
              active += 1;
              most = Math.max(most, active);
              await new Promise((resolve) => setTimeout(resolve, 250));
              active -= 1;
              if (runs === 1) throw new Error('synthetic');
            },
          },
        ],
        { onError: (job) => errors.push(job) },
      );
      scheduler.start();
      scheduler.start(); // harmless
      await jest.advanceTimersByTimeAsync(1_040);
      expect([runs, most, errors]).toEqual([3, 1, ['slow']]);
      const stopped = scheduler.stop();
      await jest.advanceTimersByTimeAsync(1_000);
      await stopped;
      const after = runs;
      await jest.advanceTimersByTimeAsync(5_000);
      expect(runs).toBe(after);
    } finally {
      jest.useRealTimers();
    }
  });

  it('runs a daily job at its India time', async () => {
    jest.useFakeTimers({ now: at('2026-12-03T21:29:00Z') });
    try {
      const times: string[] = [];
      const scheduler = new Scheduler([
        {
          name: 'daily',
          every: { kind: 'daily', hour: 3, minute: 0 },
          run: () => {
            times.push(new Date().toISOString());
            return Promise.resolve();
          },
        },
      ]);
      scheduler.start();
      await jest.advanceTimersByTimeAsync(47 * 60 * 60 * 1000);
      await scheduler.stop();
      expect(times).toEqual(['2026-12-03T21:30:00.000Z', '2026-12-04T21:30:00.000Z']);
    } finally {
      jest.useRealTimers();
    }
  });

  it('runs one by hand, joining a run in progress', async () => {
    let runs = 0;
    const scheduler = new Scheduler([
      {
        name: 'one',
        every: { kind: 'interval', ms: 1 },
        run: async () => {
          runs += 1;
          await Promise.resolve();
        },
      },
    ]);
    const [status] = await Promise.all([scheduler.runNow('one'), scheduler.runNow('one')]);
    expect([runs, status.runs, status.failures]).toEqual([1, 1, 0]);
    await expect(scheduler.runNow('none')).rejects.toThrow('no job named none');
  });

  it('reports the attempt each caller joined even when the clock stays still', async () => {
    const now = at('2026-12-24T03:30:00Z');
    let fail = false;
    const scheduler = new Scheduler(
      [
        {
          name: 'scan',
          every: { kind: 'interval', ms: 1000 },
          run: () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve()),
        },
      ],
      { now: () => now },
    );
    expect((await scheduler.runNow('scan')).succeeded).toBe(true);
    fail = true;
    const joined = await Promise.all([scheduler.runNow('scan'), scheduler.runNow('scan')]);
    for (const status of joined)
      expect(status).toMatchObject({ succeeded: false, runs: 2, failures: 1, lastSucceeded: now });
    fail = false;
    expect(await scheduler.runNow('scan')).toMatchObject({ succeeded: true, runs: 3, failures: 1 });
  });

  it('refuses two jobs with one name', () => {
    const job = {
      name: 'x',
      every: { kind: 'interval' as const, ms: 1 },
      run: () => Promise.resolve(),
    };
    expect(() => new Scheduler([job, job])).toThrow('two jobs');
  });
});

describe('checkHealth', () => {
  it('shows what is turned off, and is ready without it', async () => {
    expect(
      await checkHealth([
        { name: 'fine', check: () => Promise.resolve() },
        { name: 'absent', off: true, check: () => Promise.reject(new Error('not asked')) },
      ]),
    ).toEqual({ status: 'ok', checks: { fine: 'ok', absent: 'off' } });
  });

  it('reports every check, and never an error’s message', async () => {
    const report = await checkHealth(
      [
        { name: 'fine', check: () => Promise.resolve() },
        { name: 'down', check: () => Promise.reject(new TypeError('host secret.internal')) },
        {
          name: 'throws',
          check: () => {
            throw new RangeError('secret');
          },
        },
        { name: 'hangs', check: () => new Promise(() => undefined) },
      ],
      20,
    );
    expect(report).toEqual({
      status: 'failing',
      checks: { fine: 'ok', down: 'TypeError', throws: 'RangeError', hangs: 'timeout' },
    });
  });
});

const settings: Record<string, string> = {
  ARCHIVE_BUCKET: 'b',
  ARCHIVE_REGION: 'r',
  ARCHIVE_ACCESS_KEY_ID: 'i',
  ARCHIVE_SECRET_ACCESS_KEY: 's',
};
for (const database of DATABASES) {
  settings[passwordVariable(`${database}_app`)] = 'synthetic';
  settings[passwordVariable(`${database}_migrator`)] = 'synthetic';
}

describe('settings', () => {
  const env = settings;

  it('connect each role to its own database', () => {
    const config = readConfig(env);
    expect(config.database('kalakar_vault', 'app')).toMatchObject({
      database: 'kalakar_vault',
      user: 'kalakar_vault_app',
      port: 5433,
    });
    expect(config.createArchiveBucket).toBe(false);
    expect(() => config.database('kalakar_campaign', 'app')).toThrow('not a production database');
  });

  it('name everything that is missing, at once, and no value', () => {
    const broken = { ...env, HOST_HTTP_PORT: 'secret', ARCHIVE_BUCKET: '' };
    expect(() => readConfig(broken)).toThrow(
      'missing settings: HOST_HTTP_PORT (a port), ARCHIVE_BUCKET',
    );
    expect(() => readConfig({})).toThrow('PGPW_KALAKAR_VAULT_APP');
  });

  it('know the nineteen databases of plan §B4.7', () => {
    expect(DATABASES).toHaveLength(19);
  });
});

describe('the address a request came from', () => {
  // The smallest backend there can be: it answers where it was called from.
  const whence: Bff = {
    name: 'whence',
    isPublic: () => true,
    handle: ({ browser }) =>
      Promise.resolve({ status: 200, body: { ip: browser?.ip?.reveal() ?? null } }),
  };
  const asked = async (proxies: string | undefined): Promise<unknown> => {
    const { http } = readConfig({ ...settings, HOST_HTTP_TRUSTED_PROXIES: proxies });
    const app = await NestFactory.create<NestExpressApplication>(
      HttpModule.with({
        gateway: { bffs: [whence], limits: rateLimits({ KALAKAR_ENV: 'test' }) },
        health: () => [],
      }),
    );
    app.useLogger(false);
    trustProxies(app, http.trustedProxies);
    await app.listen(0, '127.0.0.1');
    try {
      const { body } = (await supertest(app.getHttpServer())
        .get('/api/whence/')
        .set('x-forwarded-for', '198.51.100.7, 203.0.113.9')) as { body: { ip: unknown } };
      return body.ip;
    } finally {
      await app.close();
    }
  };

  it('is the connection’s own, whatever a caller claims', async () => {
    expect(await asked(undefined)).toBe('127.0.0.1');
    expect(await asked('10.0.0.0/8')).toBe('127.0.0.1');
  });

  it('is what our own proxy saw, and not what the caller told it', async () => {
    expect(await asked('127.0.0.1')).toBe('203.0.113.9');
    expect(await asked('127.0.0.0/8, 203.0.113.9')).toBe('198.51.100.7');
  });

  it('is never taken from a list that is not addresses', () => {
    for (const wrong of ['true', '1', 'proxy.internal', '10.0.0.0/99', '127.0.0.1,']) {
      expect(() => readConfig({ ...settings, HOST_HTTP_TRUSTED_PROXIES: wrong })).toThrow(
        'HOST_HTTP_TRUSTED_PROXIES',
      );
    }
  });
});

describe('logging', () => {
  it('keeps an error’s kind and code, never its message', () => {
    const error = Object.assign(new Error('someone@example.test'), { code: '23514' });
    expect(errorFields(error)).toEqual({ error: 'Error', code: '23514' });
    const odd = Object.assign(new Error('x'), { code: 'a secret' });
    expect(errorFields(odd)).toEqual({ error: 'Error' });
    expect(errorFields('secret')).toEqual({ error: 'unknown' });
  });

  it('runs the redactor on every line', () => {
    const line = logLine(
      'info',
      'module.note',
      {
        note: 'Synthetic chip on the rim',
        detail: 'from someone@example.test',
        email: 'x',
        rows: 3,
        host: '127.0.0.1',
        port: 3000,
      },
      at('2026-12-03T10:00:00Z'),
    );
    expect(JSON.parse(line)).toEqual({
      at: '2026-12-03T10:00:00.000Z',
      level: 'info',
      event: 'module.note',
      note: '[redacted]',
      detail: 'from [redacted]',
      email: '[redacted]',
      rows: 3,
      host: '[redacted]',
      port: 3000,
    });
  });
});
