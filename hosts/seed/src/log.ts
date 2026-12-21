import type { LoggerService } from '@nestjs/common';
import { Telemetry, type Log } from '@kalakar/observability';

export { errorFields, logLine, type Log } from '@kalakar/observability';

export const telemetry = new Telemetry((line) => {
  process.stdout.write(line + '\n');
});
export const writeLog = telemetry.log;

/** Framework diagnostics can quote the body or stack. Only report that they occurred. */
export function framework(log: Log): LoggerService {
  return {
    log: () => undefined,
    warn: () => {
      log('info', 'framework.warning');
    },
    error: () => {
      log('error', 'framework.failed');
    },
    fatal: () => {
      log('error', 'framework.failed');
    },
  };
}
