import { expect, it } from '@jest/globals';
import { ContractRegistry, GIFTING } from '@kalakar/contracts';
import { CORPORATE } from '../../src/index.js';

it.each([undefined, 'Production', 'preview', 'production'])(
  'never binds sample intake in %s',
  async (value) => {
    const contracts = new ContractRegistry();
    const running = await CORPORATE.start({
      env: { KALAKAR_ENV: value },
      contracts,
      provide: contracts.bind.bind(contracts),
    });
    expect(contracts.find(GIFTING)).toBeUndefined();
    expect(running.outboxes).toBeUndefined();
  },
);
