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
  const endpoint = `http://${container.getHost()}:${container.getMappedPort(9000).toString()}`;
  try {
    // Ready by its health check, MinIO may still answer 503 to S3 for a moment (ci run 108).
    for (let tries = 0; (await fetch(endpoint)).status === 503; tries += 1) {
      if (tries === 60) throw new Error('MinIO answered 503 for 30 seconds');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch (error) {
    await container.stop();
    throw error;
  }
  return {
    endpoint,
    accessKeyId,
    secretAccessKey,
    async stop() {
      await container.stop();
    },
  };
}
