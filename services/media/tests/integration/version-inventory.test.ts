import { expect, it } from '@jest/globals';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  PutObjectCommand,
  PutBucketVersioningCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { mint, startMinio } from '@kalakar/testing';
import { versionInventory } from '../../src/infrastructure/version-inventory.js';

// Synthetic history in two disposable buckets on one test server. No deployment access.
it('finds every historical version and marker for just this asset without changing either bucket', async () => {
  const minio = await startMinio();
  const client = new S3Client({
    endpoint: minio.endpoint,
    region: 'ap-south-1',
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  });
  try {
    const asset = mint('asset').id;
    const other = mint('asset').id;
    for (const Bucket of ['first-copy', 'second-copy']) {
      await client.send(new CreateBucketCommand({ Bucket }));
      const source = versionInventory(client, Bucket);
      await expect(source.versions(asset)).rejects.toThrow('not versioned');
      await client.send(
        new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status: 'Enabled' } }),
      );
      const put = async (Key: string, Body: string) =>
        (await client.send(new PutObjectCommand({ Bucket, Key, Body }))).VersionId;
      await put('master/' + other, 'unrelated');
      const expected = [];
      for (const key of [
        'master/' + asset,
        'variant/' + asset + '/tiny.webp',
        'pub/' + asset + '/tiny.webp',
      ]) {
        expected.push({ key, marker: false, version_id: await put(key, 'first') });
        expected.push({ key, marker: false, version_id: await put(key, 'second') });
      }
      const key = 'pub/' + asset + '/tiny.webp';
      const marker = await client.send(new DeleteObjectCommand({ Bucket, Key: key }));
      expected.push({ key, marker: true, version_id: marker.VersionId });
      const versions = await source.versions(asset);
      expect(versions).toHaveLength(7);
      expect(versions).toEqual(expect.arrayContaining(expected));
      expect(await source.versions(asset)).toEqual(versions);
    }
  } finally {
    client.destroy();
    await minio.stop();
  }
}, 120000);
