import { All, Controller, Inject, Module, Req, Res, type DynamicModule } from '@nestjs/common';
import { ADMIN_REQUEST_HEADER } from '@kalakar/contracts/admin';
import { OPS_REQUEST_HEADER } from '@kalakar/contracts/ops';
import { Personal } from '@kalakar/privacy';
import type { RawBodyRequest } from '@nestjs/common';
import { NestApplicationContextOptions } from '@nestjs/common/interfaces/nest-application-context-options.interface.js';
import type { NextFunction, Request, Response } from 'express';
import { Gateway, type GatewayOptions } from './gateway.js';

export const GATEWAY = Symbol('gateway');

/**
 * How a program that serves the gateway creates its HTTP app: the exact bytes of a request are kept
 * beside its parsed body, because a webhook's signature is checked against them (task 2.04).
 */
export const HTTP_OPTIONS = Object.assign(new NestApplicationContextOptions(), { rawBody: true });

/** Install before body parsing, including for health, misses and malformed JSON. */
export function securityHeaders(request: Request, response: Response, next: NextFunction): void {
  response.removeHeader('x-powered-by');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('x-frame-options', 'DENY');
  response.setHeader('referrer-policy', 'strict-origin-when-cross-origin');
  response.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader(
    'content-security-policy',
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
  if (request.secure) response.setHeader('strict-transport-security', 'max-age=31536000');
  next();
}

@Controller('api')
export class GatewayController {
  constructor(@Inject(GATEWAY) private readonly gateway: Gateway) {}

  @All('*path')
  async route(@Req() request: RawBodyRequest<Request>, @Res() response: Response): Promise<void> {
    const range = request.get('range');
    const result = await this.gateway.handle({
      method: request.method,
      path: request.path.replace(/^\/api/, ''),
      query: request.query as Record<string, string | string[]>,
      body: request.body as unknown,
      authorization: request.get('authorization'),
      correlationId: request.get('x-correlation-id'),
      raw: {
        // The bytes are kept only where the program was created with `rawBody` (main.ts).
        body: request.rawBody ?? new Uint8Array(),
        header: (name) => request.get(name),
      },
      browser: {
        ...(range !== undefined && { range }),
        cookie: request.get('cookie'),
        host: request.get('host'),
        origin: request.get('origin'),
        fetchSite: request.get('sec-fetch-site'),
        adminRequest: request.get(ADMIN_REQUEST_HEADER) === '1',
        opsRequest: request.get(OPS_REQUEST_HEADER) === '1',
        ip: request.ip === undefined ? null : Personal.of(request.ip),
        userAgent: personal(request.get('user-agent')),
      },
    });
    for (const [name, value] of Object.entries(result.headers ?? {}))
      response.setHeader(name, typeof value === 'string' ? value : [...value]);
    response.setHeader('x-correlation-id', result.correlationId);
    const cache = result.headers?.['cache-control'];
    response.setHeader('cache-control', typeof cache === 'string' ? cache : 'no-store');
    response.status(result.status);
    if (result.body === undefined) response.end();
    // A picture's bytes (the buyer BFF stands in for the CDN, decision 0040), sent as they are.
    else if (result.body instanceof Uint8Array) response.end(Buffer.from(result.body));
    else response.json(result.body);
  }
}

function personal(text: string | undefined): Personal | null {
  return text === undefined ? null : Personal.of(text);
}

/** The gateway as a Nest module, given the BFFs the host has started. */
@Module({})
export class GatewayModule {
  static with(options: GatewayOptions): DynamicModule {
    return {
      module: GatewayModule,
      controllers: [GatewayController],
      providers: [{ provide: GATEWAY, useValue: new Gateway(options) }],
    };
  }
}
