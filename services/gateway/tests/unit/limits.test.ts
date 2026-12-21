import 'reflect-metadata';
import { expect, it, jest } from '@jest/globals';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import type { App } from 'supertest/types.js';
import { GatewayModule, HTTP_OPTIONS } from '../../src/index.js';
import { Limiter, rateLimits } from '../../src/limits.js';

const configured = {
  GATEWAY_REQUESTS_PER_MINUTE: '4',
  GATEWAY_SENSITIVE_PER_MINUTE: '2',
  GATEWAY_TRACKED_ADDRESSES: '2',
};
const sample = rateLimits(configured);
it('requires all settings in production, including an unrecognised environment', () => {
  expect(sample).toEqual({ perMinute: 4, sensitivePerMinute: 2, addresses: 2 });
  for (const name of Object.keys(configured)) {
    for (const value of [undefined, '', '0', '-1', '1.1', '1e2', ' 1', '9007199254740992']) {
      expect(() => rateLimits({ ...configured, [name]: value })).toThrow(name);
    }
  }
  for (const value of ['production', 'Development', 'test '])
    expect(() => rateLimits({ KALAKAR_ENV: value })).toThrow();
  for (const value of ['test', 'development'])
    expect(rateLimits({ KALAKAR_ENV: value }).perMinute).toBeGreaterThan(0);
});
it('shares a budget across routes and refills continuously even when rejected', () => {
  const limits = new Limiter(sample);
  for (const path of ['/shop', '/a', '/b', '/x']) expect(limits.retryAfter('a', path, 0)).toBe(0);
  expect(limits.retryAfter('a', '/b', 0)).toBe(15);
  expect(limits.retryAfter('b', '/b', 0)).toBe(0);
  expect(limits.retryAfter('a', '/b', 10001)).toBe(5);
  expect(limits.retryAfter('a', '/b', 14999)).toBe(1);
  expect(limits.retryAfter('a', '/b', 15000)).toBe(0);
  expect(limits.retryAfter('a', '/b', 15000)).toBe(15);
});
it('caps a partial refill at one bucket even if the client used only one request', () => {
  const limits = new Limiter(sample);
  expect(limits.retryAfter('a', '/', 0)).toBe(0);
  for (let i = 0; i < sample.perMinute; i += 1) expect(limits.retryAfter('a', '/', 59999)).toBe(0);
  expect(limits.retryAfter('a', '/', 59999)).toBe(15);
});
it('groups staff and buyer authentication with enquiries without counting public reads as sign-ins', () => {
  const limits = new Limiter({ ...sample, perMinute: 30 });
  for (const path of ['/buyer/gifting-mode', '/admin/auth/sign-in', '/buyer/gifting'])
    expect(limits.retryAfter('a', path, 0)).toBe(0);
  for (const path of ['/buyer/auth', '/ops/auth/refresh', '/buyer/gifting', '/buyer/auth/google'])
    expect(limits.retryAfter('a', path, 0)).toBe(30);
  expect(limits.retryAfter('a', '/buyer/home', 0)).toBe(0);
  expect(limits.retryAfter('a', '/ops/auth/refresh', 29999)).toBe(1);
  expect(limits.retryAfter('a', '/buyer/gifting', 30000)).toBe(0);
});
it('bounds memory and expires the idle peer without evicting a recently used address', () => {
  const limits = new Limiter(sample);
  expect(limits.retryAfter('a', '/', 0)).toBe(0);
  expect(limits.retryAfter('b', '/', 0)).toBe(0);
  expect(limits.retryAfter('a', '/', 59999)).toBe(0);
  expect(limits.retryAfter('c', '/', 59999)).toBe(60);
  expect(limits.retryAfter('c', '/', 60000)).toBe(0);
  expect(limits.retryAfter('d', '/', 60000)).toBe(60);
  expect(limits.retryAfter('d', '/', 120000)).toBe(0);
});
it('returns a non-cacheable 429 before token or BFF work, even when forwarding headers change', async () => {
  const verify = jest.fn(() => Promise.resolve(null));
  const handle = jest.fn(() => Promise.resolve({ status: 200 }));
  const mod = await Test.createTestingModule({
    imports: [
      GatewayModule.with({
        bffs: [{ name: 'buyer', isPublic: () => true, handle }],
        limits: { ...sample, perMinute: 1 },
        verifier: { verify },
      }),
    ],
  }).compile();
  const app = mod.createNestApplication(HTTP_OPTIONS);
  await app.init();
  try {
    const http = supertest(app.getHttpServer() as App);
    await http.get('/api/buyer/home').set('x-forwarded-for', '192.0.2.5').expect(200);
    const res = await http
      .post('/api/buyer/gifting')
      .set('x-forwarded-for', '192.0.2.6')
      .set('authorization', 'Bearer bad')
      .expect(429);
    expect(res.headers['retry-after']).toMatch(/^[1-9][0-9]*$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-correlation-id']).toMatch(/^req_/);
    expect(res.body).toEqual({ status: 429, title: 'too many requests' });
    expect(handle).toHaveBeenCalledTimes(1);
    expect(verify).not.toHaveBeenCalled();
  } finally {
    await app.close();
  }
});
