// Makes the development buckets on the local MinIO that compose's host is given (decision 0095):
// Media's two (its library versioned, its quarantine not), Artisan's scans and local e-mail's.
//   pnpm --filter @kalakar/svc-media exec node scripts/dev-buckets.mjs
// Reads MINIO_ROOT_USER and MINIO_ROOT_PASSWORD from .env; prints no secret. Safe to run again.
import {
  CreateBucketCommand,
  PutBucketVersioningCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';

process.loadEnvFile(new URL('../../../.env', import.meta.url));
const accessKeyId = process.env['MINIO_ROOT_USER'] ?? '';
const secretAccessKey = process.env['MINIO_ROOT_PASSWORD'] ?? '';
if (!accessKeyId || !secretAccessKey) {
  process.stderr.write(
    'dev-buckets: MINIO_ROOT_USER and MINIO_ROOT_PASSWORD must be set in .env\n',
  );
  process.exit(1);
}

const BUCKETS = [
  { name: 'kalakar-dev-quarantine', versioned: false },
  { name: 'kalakar-dev-media', versioned: true },
  { name: 'kalakar-dev-agreements', versioned: false },
  { name: 'kalakar-dev-mail', versioned: false },
];

const client = new S3Client({
  region: 'ap-south-1',
  endpoint: 'http://127.0.0.1:9000',
  forcePathStyle: true,
  credentials: { accessKeyId, secretAccessKey },
});

/** @param {string} line */
const say = (line) => process.stdout.write(line + '\n');

try {
  for (const { name, versioned } of BUCKETS) {
    let made = true;
    try {
      await client.send(new CreateBucketCommand({ Bucket: name }));
    } catch (error) {
      const code = error instanceof S3ServiceException ? error.name : '';
      if (code !== 'BucketAlreadyOwnedByYou' && code !== 'BucketAlreadyExists') throw error;
      made = false;
    }
    if (versioned) {
      await client.send(
        new PutBucketVersioningCommand({
          Bucket: name,
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      );
    }
    say(`${name}: ${made ? 'made' : 'already there'}${versioned ? ', versioned' : ''}`);
  }
} finally {
  client.destroy();
}
