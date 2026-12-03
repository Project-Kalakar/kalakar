import { describe, expect, it } from '@jest/globals';
import { ContractRegistry, MEDIA_DESK, type RunningModule } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import { MEDIA } from '../../src/index.js';

const start = (env: Record<string, string>, contracts = new ContractRegistry()) =>
  MEDIA.start({
    env,
    contracts,
    provide: (token, implementation) => {
      contracts.bind(token, implementation);
    },
  });
const health = ({ health: checks = [] }: RunningModule) =>
  checks.map(({ name, off }) => [name, off]);

describe('a host without Media', () => {
  it('says so in its health, and refuses every Media command', async () => {
    const contracts = new ContractRegistry();
    const running = await start({ KALAKAR_ENV: 'development' }, contracts);
    expect(health(running)).toEqual([['media', true]]);
    await expect(
      contracts.resolve(MEDIA_DESK).confirmUpload(
        {
          actor: mint('user').displayId,
          onBehalfOf: null,
          sessionId: mint('user').id,
          correlationId: mint('req').displayId,
        },
        mint('asset').id,
      ),
    ).rejects.toMatchObject({ code: 'MEDIA.NOT_CONFIGURED' });
  });

  it('is refused in production, unless it is turned off on purpose', async () => {
    await expect(start({})).rejects.toMatchObject({ code: 'MEDIA.NOT_CONFIGURED' });
    await expect(start({ KALAKAR_ENV: 'production', MEDIA_OFF: 'no' })).rejects.toMatchObject({
      code: 'MEDIA.NOT_CONFIGURED',
    });
    expect(health(await start({ MEDIA_OFF: 'true' }))).toEqual([['media', true]]);
  });
});
