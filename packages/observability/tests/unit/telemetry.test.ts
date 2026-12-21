import { EventEmitter } from 'node:events';
import { expect, it, jest } from '@jest/globals';
import { Telemetry, errorFields, logLine } from '../../src/index.js';

function fixture() {
  let time = 0;
  const lines: string[] = [];
  const telemetry = new Telemetry(
    (line) => lines.push(line),
    () => time,
  );
  const records = (event: string) =>
    lines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((row) => row['event'] === event);
  const request = (statusCode: number) => {
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    const next = jest.fn();
    telemetry.http({ url: '/?secret=forbidden' }, response, next);
    expect(next).toHaveBeenCalledTimes(1);
    response.statusCode = statusCode;
    time += 3;
    return response;
  };
  return { lines, records, request, telemetry };
}

it('redacts events and codes, reserves envelope fields and discards error text', () => {
  const error = Object.assign(new Error('forbidden'), {
    name: 'invalid name',
    code: 'secret with spaces',
  });
  expect(errorFields(error)).toEqual({ error: 'Error' });
  expect(errorFields(Object.assign(new TypeError('forbidden'), { code: '40001' }))).toEqual({
    error: 'TypeError',
    code: '40001',
  });
  expect(errorFields(null)).toEqual({ error: 'unknown' });
  const line = logLine(
    'error',
    'a@example.test',
    {
      at: 'bad',
      event: 'forged',
      level: 'info',
      note: 'forbidden',
      ip: 'x',
      data: ['a@example.test'],
    },
    new Date(0),
  );
  expect(JSON.parse(line)).toEqual({
    at: new Date(0).toISOString(),
    event: '[redacted]',
    level: 'error',
    note: '[redacted]',
    ip: '[redacted]',
    data: ['[redacted]'],
  });
});

it('measures each sent response once, carries active requests over and excludes aborted latency', () => {
  const { telemetry, request, records, lines } = fixture();
  const slow = request(200);
  for (const status of [300, 400, 500, 503]) {
    const response = request(status);
    response.emit('finish');
    response.emit('close');
  }
  const lost = request(503);
  lost.emit('close');
  lost.emit('finish');
  telemetry.report();
  slow.emit('finish');
  telemetry.report();
  expect(records('host.metrics')).toMatchObject([
    {
      windowMs: 18,
      active: 1,
      http2xx: 0,
      http3xx: 1,
      http4xx: 1,
      http5xx: 2,
      aborted: 1,
      totalMs: 12,
      longestMs: 3,
      errors: 2,
      alarms: 0,
    },
    {
      windowMs: 0,
      active: 0,
      http2xx: 1,
      http3xx: 0,
      http4xx: 0,
      http5xx: 0,
      aborted: 0,
      totalMs: 18,
      longestMs: 18,
      errors: 0,
      alarms: 0,
    },
  ]);
  expect(records('http.failed')).toMatchObject([
    { level: 'error', status: 500 },
    { level: 'error', status: 503 },
  ]);
  expect(records('host.issue')).toMatchObject([{ group: 'error/http.failed', count: 2 }]);
  expect(lines.join('')).not.toContain('forbidden');
});

it('tracks first and last error time with a fixed number of groups and flushes once on stop', () => {
  jest.useFakeTimers({ now: 0 });
  try {
    const { telemetry, records, lines } = fixture();
    const stop = telemetry.start();
    telemetry.log('info', 'host.loaded');
    telemetry.log('error', 'job.failed', { email: 'private' });
    jest.advanceTimersByTime(1000);
    telemetry.log('error', 'job.failed');
    telemetry.log('alarm', 'event.parked');
    for (let i = 0; i < 100; i++) telemetry.log('alarm', 'dynamic-' + String(i));
    jest.advanceTimersByTime(58999);
    expect(records('host.metrics')).toHaveLength(0);
    jest.advanceTimersByTime(1);
    expect(records('host.metrics')).toMatchObject([{ errors: 2, alarms: 101 }]);
    telemetry.log('error', 'bff.failed');
    stop();
    jest.advanceTimersByTime(120000);
    expect(records('host.metrics')).toMatchObject([
      { errors: 2, alarms: 101 },
      { errors: 1, alarms: 0 },
    ]);
    expect(records('host.issue')).toMatchObject([
      {
        group: 'error/job.failed',
        count: 2,
        firstAt: new Date(0).toISOString(),
        lastAt: new Date(1000).toISOString(),
      },
      { group: 'alarm/event.parked', count: 1 },
      { group: 'alarm/other', count: 100 },
      { group: 'error/bff.failed', count: 1 },
    ]);
    expect(lines.join('')).not.toContain('private');
  } finally {
    jest.useRealTimers();
  }
});
