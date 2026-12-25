import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { AccessTokenVerifier, Bff, BffRequest, CallerIdentity } from '@kalakar/contracts';
import { newId, toDisplayId } from '@kalakar/ids';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import supertest from 'supertest';
import type { Express } from 'express';
import type { App } from 'supertest/types.js';
import {
  Gateway,
  rateLimits,
  GatewayModule,
  HTTP_OPTIONS,
  securityHeaders,
} from '../../src/index.js';

const limits = rateLimits({ KALAKAR_ENV: 'test' });
const caller: CallerIdentity = {
  actor: toDisplayId('user', newId('user')),
  onBehalfOf: null,
  sessionId: newId('user'),
};
const verifier: AccessTokenVerifier = {
  verify: (token) => {
    if (token === 'broken') return Promise.reject(new Error('key store down'));
    return Promise.resolve(token === 'good' ? caller : null);
  },
};
const seen: BffRequest[] = [];
const errors: string[] = [];
const buyer: Bff = {
  name: 'buyer',
  isPublic: (method, path) => method === 'GET' && path === '/open',
  handle: (request) => {
    seen.push(request);
    if (request.path === '/throws') throw new Error('secret detail');
    if (request.path === '/empty') return Promise.resolve({ status: 204 });
    if (request.path === '/picture') {
      return Promise.resolve({
        status: 200,
        body: new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0xff]),
        headers: { 'content-type': 'image/webp', 'cache-control': 'public, max-age=300' },
      });
    }
    return Promise.resolve({ status: 200, body: { path: request.path }, headers: { etag: 'x' } });
  },
};

/** Another company's signed calls: it is given the request as it was sent. */
const signed: Bff = {
  name: 'signed',
  wantsRaw: true,
  isPublic: () => true,
  handle: (request) => {
    seen.push(request);
    return Promise.resolve({ status: 204 });
  },
};

let app: INestApplication<App>;
beforeAll(async () => {
  const module = await Test.createTestingModule({
    imports: [
      GatewayModule.with({
        bffs: [buyer, signed],
        limits,
        verifier,
        onError: (bff, id, error) => errors.push(`${bff} ${id} ${String(error)}`),
      }),
    ],
  }).compile();
  app = module.createNestApplication(HTTP_OPTIONS);
  app.use(securityHeaders);
  await app.init();
});
afterAll(() => app.close());

const http = () => supertest(app.getHttpServer());
const last = () => seen.at(-1);

it('keeps the browser Range header for partial media without inventing one', async () => {
  await http().get('/api/buyer/open').set('Range', 'bytes=42-').expect(200);
  expect(last()?.browser?.range).toBe('bytes=42-');
  await http().get('/api/buyer/open').expect(200);
  expect(last()?.browser).not.toHaveProperty('range');
});

describe('HTTP security headers', () => {
  it('covers success, auth refusal, misses and parser failures without advertising Express', async () => {
    const requests = [
      http().get('/api/buyer/open').expect(200),
      http().get('/api/buyer/orders').expect(401),
      http().get('/absent').expect(404),
      http().post('/api/buyer/orders').type('json').send('{').expect(400),
    ];
    for (const request of requests) {
      const result = await request.set('X-Forwarded-Proto', 'https');
      expect(result.headers).toMatchObject({
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
        'content-security-policy':
          "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
      });
      expect(result.headers['x-powered-by']).toBeUndefined();
      expect(result.headers['strict-transport-security']).toBeUndefined();
    }
  });
  it('sets HSTS only when Express resolves the transport as secure', async () => {
    const express = app.getHttpAdapter().getInstance() as Express;
    express.set('trust proxy', 'loopback');
    try {
      await http()
        .get('/api/buyer/open')
        .set('X-Forwarded-Proto', 'https')
        .expect('Strict-Transport-Security', 'max-age=31536000');
    } finally {
      express.set('trust proxy', false);
    }
  });
});

describe('auth check', () => {
  it('lets a verified caller through, and tells the BFF who it is', async () => {
    const response = await http()
      .get('/api/buyer/orders?a=1&a=2')
      .set('authorization', 'Bearer good');
    expect(response.status).toBe(200);
    expect(last()).toMatchObject({ path: '/orders', caller, query: { a: ['1', '2'] } });
  });

  it('refuses a route without a caller unless the BFF declares it public', async () => {
    expect((await http().get('/api/buyer/orders')).status).toBe(401);
    expect((await http().post('/api/buyer/open')).status).toBe(401);
    expect((await http().get('/api/buyer/open')).status).toBe(200);
    expect(last()?.caller).toBeNull();
  });

  it.each([
    ['an unknown token', 'Bearer nope'],
    ['another scheme', 'Basic Z29vZA=='],
    ['no token', 'Bearer '],
    ['two tokens', 'Bearer good good'],
    ['a verifier that cannot decide', 'Bearer broken'],
  ])('refuses %s, on a public route too', async (_name, authorization) => {
    const before = seen.length;
    for (const path of ['/api/buyer/orders', '/api/buyer/open']) {
      const response = await http().get(path).set('authorization', authorization);
      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toBe('Bearer');
    }
    expect(seen).toHaveLength(before);
  });

  it('refuses every token until SVC-01 provides a verifier', async () => {
    const gateway = new Gateway({ bffs: [buyer], limits });
    const response = await gateway.handle({
      method: 'GET',
      path: '/buyer/orders',
      query: {},
      body: undefined,
      authorization: 'Bearer good',
      correlationId: undefined,
    });
    expect(response.status).toBe(401);
  });
});

describe('routing', () => {
  it('passes the method and body, and returns the BFF’s answer', async () => {
    const response = await http()
      .post('/api/buyer/cart/lines')
      .set('authorization', 'Bearer good')
      .send({ qty: 1 });
    expect(last()).toMatchObject({ method: 'POST', path: '/cart/lines', body: { qty: 1 } });
    expect(response.headers['etag']).toBe('x');
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({ path: '/cart/lines' });
  });

  it('sends bytes as they are, with their own type and cache rule (a picture, decision 0040)', async () => {
    const response = await http()
      .get('/api/buyer/picture')
      .set('authorization', 'Bearer good')
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          done(null, Buffer.concat(chunks));
        });
      });
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers['cache-control']).toBe('public, max-age=300');
    expect([...(response.body as Buffer)]).toEqual([0x52, 0x49, 0x46, 0x46, 0x00, 0xff]);
  });

  it('answers 204 with no body', async () => {
    const response = await http().get('/api/buyer/empty').set('authorization', 'Bearer good');
    expect([response.status, response.text]).toEqual([204, '']);
  });

  it.each(['/api/unknown/x', '/api/constructor/x', '/api/'])('does not find %s', async (path) => {
    expect((await http().get(path).set('authorization', 'Bearer good')).status).toBe(404);
  });

  it.each([
    '/buyer/open/../orders',
    '/buyer//open',
    '/buyer/a%2fb',
    '/buyer/a%5Cb',
    '/buyer/./open',
  ])('refuses the ambiguous path %s', async (path) => {
    const gateway = new Gateway({ bffs: [buyer], limits, verifier });
    const before = seen.length;
    const response = await gateway.handle({
      method: 'GET',
      path,
      query: {},
      body: undefined,
      authorization: 'Bearer good',
      correlationId: undefined,
    });
    expect(response.status).toBe(400);
    expect(seen).toHaveLength(before);
  });

  it('shows nothing of an error but the correlation ID', async () => {
    const response = await http().get('/api/buyer/throws').set('authorization', 'Bearer good');
    expect(response.status).toBe(500);
    expect(response.text).not.toContain('secret');
    expect(errors.at(-1)).toContain(response.headers['x-correlation-id']);
  });

  it('refuses two BFFs with one name', () => {
    expect(() => new Gateway({ bffs: [buyer, buyer], limits })).toThrow('share a name');
  });
});

describe('a signed call (task 2.04)', () => {
  it('gives a BFF that asks the exact bytes and the headers, and no other BFF', async () => {
    // Two spaces and an escape that parsing and printing again would lose.
    const body = '{"a":  1, "b": "\\u0915"}';
    await http()
      .post('/api/signed/x')
      .set('content-type', 'application/json')
      .set('x-signature', 'abc')
      .send(body)
      .expect(204);
    expect(Buffer.from(last()?.raw?.body ?? []).toString()).toBe(body);
    expect(last()?.raw?.header('X-Signature')).toBe('abc');
    expect(last()?.raw?.header('x-nothing')).toBeUndefined();
    await http().get('/api/buyer/open').expect(200);
    expect(last()).not.toHaveProperty('raw');
  });
});

describe('correlation', () => {
  it('keeps a well-formed ID and replaces anything else', async () => {
    const id = toDisplayId('req', newId('req'));
    const kept = await http().get('/api/buyer/open').set('x-correlation-id', id);
    expect(kept.headers['x-correlation-id']).toBe(id);
    expect(last()?.correlationId).toBe(id);
    for (const bad of ['x', 'req_short', caller.actor]) {
      const response = await http().get('/api/buyer/open').set('x-correlation-id', bad);
      expect(response.headers['x-correlation-id']).toMatch(/^req_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
      expect(response.headers['x-correlation-id']).not.toBe(bad);
    }
  });
});
