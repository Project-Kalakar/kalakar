import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { CreateBucketCommand, GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Personal } from '@kalakar/privacy';
import { startMinio, type TestMinio } from '@kalakar/testing';
import { localEmail } from '../../src/infrastructure/email.js';

// Task 2.34's local stand-in (decision 0088): a message is written to a development bucket under its
// send key, once. Every address and word is invented (§B14).
let minio: TestMinio;
let s3: S3Client;
const BUCKET = 'kalakar-dev-mail';

const message = (text: string) => ({
  sendKey: 'notif_01KCX0000000000000000000A1/email/payout.released@1',
  to: Personal.of('maker@example.test'),
  templateKey: 'payout.released',
  templateVersion: 1,
  locale: 'en_IN' as const,
  text,
  params: [],
  isSynthetic: true,
});

beforeAll(async () => {
  minio = await startMinio();
  s3 = new S3Client({
    region: 'ap-south-1',
    endpoint: minio.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  });
  await s3.send(new CreateBucketCommand({ Bucket: BUCKET }));
}, 120_000);

afterAll(async () => {
  s3.destroy();
  await minio.stop();
});

describe('the local stand-in for e-mail', () => {
  it('writes the message under its send key once, and answers the same for a retry', async () => {
    const provider = localEmail(s3, BUCKET, 'Kalakar <hello@example.test>');
    const first = await provider.send(message('Sample subject\n\nSample body.'));
    expect(first).toEqual({
      kind: 'accepted',
      providerMessageId: 'mail/notif_01KCX0000000000000000000A1/email/payout.released@1.eml',
    });
    expect(await provider.send(message('Other words\n\nThat must not replace the first.'))).toEqual(
      first,
    );
    const object = await s3.send(
      new GetObjectCommand({
        Bucket: BUCKET,
        Key: 'mail/notif_01KCX0000000000000000000A1/email/payout.released@1.eml',
      }),
    );
    expect(await object.Body?.transformToString()).toBe(
      [
        'From: Kalakar <hello@example.test>',
        'To: maker@example.test',
        'Subject: Sample subject',
        'X-Kalakar-Send-Key: notif_01KCX0000000000000000000A1/email/payout.released@1',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Sample body.',
        '',
      ].join('\r\n'),
    );
  });

  it('reports storage it cannot reach as may-have-gone', async () => {
    const provider = localEmail(s3, 'no-such-bucket', 'a@example.test');
    expect(await provider.send(message('Subject\n\nBody'))).toEqual({ kind: 'transient' });
  });
});
