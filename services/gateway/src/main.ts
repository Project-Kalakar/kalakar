import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { rateLimits } from './limits.js';
import { GatewayModule, HTTP_OPTIONS, securityHeaders } from './http.js';

// The gateway alone (plan §B1.5). No BFF is bound, so every route is "not found".
const app = await NestFactory.create(
  GatewayModule.with({ bffs: [], limits: rateLimits(process.env) }),
  HTTP_OPTIONS,
);
app.use(securityHeaders);
app.useLogger(['error', 'warn']);
await app.listen(Number(process.env['GATEWAY_PORT'] ?? '3000'), '127.0.0.1');
