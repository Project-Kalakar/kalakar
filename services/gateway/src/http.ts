import { All, Controller, Inject, Module, Req, Res, type DynamicModule } from '@nestjs/common';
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
    });
    for (const [name, value] of Object.entries(result.headers ?? {}))
      response.setHeader(name, value);
    response.setHeader('x-correlation-id', result.correlationId);
    response.setHeader('cache-control', result.headers?.['cache-control'] ?? 'no-store');
    response.status(result.status);
    if (result.body === undefined) response.end();
    else response.json(result.body);
  }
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
