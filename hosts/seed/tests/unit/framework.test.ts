import { expect, it, jest } from '@jest/globals';
import { framework, type Log } from '../../src/log.js';

it('drops framework text and stacks before sending diagnostics to the host', () => {
  const log = jest.fn<Log>();
  const logger = framework(log);
  logger.log('private');
  logger.warn('private');
  logger.error('private', 'where');
  logger.fatal?.('private');
  expect(log.mock.calls).toEqual([
    ['info', 'framework.warning'],
    ['error', 'framework.failed'],
    ['error', 'framework.failed'],
  ]);
});
