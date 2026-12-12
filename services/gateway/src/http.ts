import { All, Controller, Inject, Module, Req, Res, type DynamicModule } from '@nestjs/common';
import { ADMIN_REQUEST_HEADER } from '@kalakar/contracts/admin';
import { Personal } from '@kalakar/privacy';
import type { Request, Response } from 'express';
import { Gateway, type GatewayOptions } from './gateway.js';

export const GATEWAY = Symbol('gateway');

@Controller('api')
export class GatewayController {
  constructor(@Inject(GATEWAY) private readonly gateway: Gateway) {}

  @All('*path')
  async route(@Req() request: Request, @Res() response: Response): Promise<void> {
    const result = await this.gateway.handle({
      method: request.method,
      path: request.path.replace(/^\/api/, ''),
      query: request.query as Record<string, string | string[]>,
      body: request.body as unknown,
      authorization: request.get('authorization'),
      correlationId: request.get('x-correlation-id'),
      browser: {
        cookie: request.get('cookie'),
        host: request.get('host'),
        origin: request.get('origin'),
        fetchSite: request.get('sec-fetch-site'),
        adminRequest: request.get(ADMIN_REQUEST_HEADER) === '1',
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
