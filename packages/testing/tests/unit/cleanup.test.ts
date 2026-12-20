import { afterEach, expect, it, jest } from '@jest/globals';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import pg from 'pg';
import { startMinio, startMongo, startPostgres } from '../../src/index.js';

afterEach(() => {
  jest.restoreAllMocks();
});

function fakeDocker() {
  const stop = jest.fn(() => Promise.resolve());
  const mounts = jest.spyOn(GenericContainer.prototype, 'withTmpFs');
  jest.spyOn(GenericContainer.prototype, 'start').mockResolvedValue({
    getHost: () => 'localhost',
    getId: () => 'test',
    getMappedPort: () => 9000,
    stop,
  } as unknown as StartedTestContainer);
  return { stop, mounts };
}

it('covers both image volumes on the Mongo server and each legacy shell', async () => {
  const { stop, mounts } = fakeDocker();
  const mongo = await startMongo(['DM-10']);
  const paths = { '/data/db': 'rw', '/data/configdb': 'rw' };
  expect(mounts.mock.calls).toEqual([[paths], [paths], [paths]]);
  expect(stop).toHaveBeenCalledTimes(2);
  await mongo.stop();
  expect(stop).toHaveBeenCalledTimes(3);
});

it('releases MinIO when its post-start probe fails', async () => {
  const { stop } = fakeDocker();
  jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('probe failed'));
  await expect(startMinio()).rejects.toThrow('probe failed');
  expect(stop).toHaveBeenCalledTimes(1);
});

it('still stops PostgreSQL if closing a client fails', async () => {
  const { stop, mounts } = fakeDocker();
  const postgres = await startPostgres([]);
  expect(mounts).toHaveBeenCalledWith({ '/var/lib/postgresql/data': 'rw' });
  jest.spyOn(pg.Pool.prototype, 'query').mockImplementation(() => {
    throw new Error('query failed');
  });
  jest.spyOn(pg.Pool.prototype, 'end').mockImplementation(() => {
    throw new Error('end failed');
  });
  await expect(postgres.asSuperuser('example', 'SELECT 1')).rejects.toThrow('query failed');
  await expect(postgres.stop()).rejects.toThrow('end failed');
  expect(stop).toHaveBeenCalledTimes(1);
});
