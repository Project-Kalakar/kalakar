import { Controller, Get, Inject, Module, Res, type DynamicModule } from '@nestjs/common';
import type { HealthCheck } from '@kalakar/contracts';
import { GatewayModule, type GatewayOptions } from '@kalakar/svc-gateway';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Response } from 'express';
import { checkHealth } from './health.js';

const HEALTH_CHECKS = Symbol('health checks');

@Controller('health')
export class HealthController {
  constructor(@Inject(HEALTH_CHECKS) private readonly checks: () => readonly HealthCheck[]) {}

  /** The process is up. */
  @Get('live')
  live(): { status: 'ok' } {
    return { status: 'ok' };
  }

  /** Everything it depends on works. */
  @Get('ready')
  async ready(@Res() response: Response): Promise<void> {
    const report = await checkHealth(this.checks());
    response
      .status(report.status === 'ok' ? 200 : 503)
      .setHeader('cache-control', 'no-store')
      .json(report);
  }
}

export interface HttpOptions {
  readonly gateway: GatewayOptions;
  readonly health: () => readonly HealthCheck[];
}

/** The host's HTTP side: the gateway, and the health endpoint. */
@Module({})
export class HttpModule {
  static with(options: HttpOptions): DynamicModule {
    return {
      module: HttpModule,
      imports: [GatewayModule.with(options.gateway)],
      controllers: [HealthController],
      providers: [{ provide: HEALTH_CHECKS, useValue: options.health }],
    };
  }
}

/** Behind our own reverse proxy, the address in the sign-in log is the visitor's and not the proxy's. */
export function trustProxies(app: NestExpressApplication, proxies: readonly string[] = []): void {
  app.set('trust proxy', [...proxies]);
}
