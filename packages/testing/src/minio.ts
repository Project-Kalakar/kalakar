import { randomBytes } from 'node:crypto';
import { GenericContainer, Wait } from 'testcontainers';
import { MINIO_IMAGE } from './images.js';

export interface TestMinio {
  readonly endpoint: string;
  readonly accessKeyId: string;
  readonly secretAccessKey: string;
  readonly stop: () => Promise<void>;
}

/** A throwaway MinIO (decision 0008), with a login generated for this run. */
export async function startMinio(): Promise<TestMinio> {
  const accessKeyId = 'kalakar-test';
  const secretAccessKey = randomBytes(18).toString('hex');
  const container = await new GenericContainer(MINIO_IMAGE)
    .withEnvironment({ MINIO_ROOT_USER: accessKeyId, MINIO_ROOT_PASSWORD: secretAccessKey })
    .withCommand(['server', '/data', '--address', ':9000'])
    .withExposedPorts(9000)
    .withWaitStrategy(Wait.forHttp('/minio/health/ready', 9000))
    .withStartupTimeout(120_000)
    .start();
  return {
    endpoint: `http://${container.getHost()}:${container.getMappedPort(9000).toString()}`,
    accessKeyId,
    secretAccessKey,
    async stop() {
      await container.stop();
    },
  };
}
