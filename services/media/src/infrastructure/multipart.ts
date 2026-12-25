import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListMultipartUploadsCommand,
  ListPartsCommand,
  S3ServiceException,
  UploadPartCommand,
  type S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MediaError } from '../domain/errors.js';

// Transport size only. Even the largest DM-15 int32 file fits in one ListParts page.
const chunk = 8 * 1024 * 1024;
export function partRange(total: number, partNumber: number) {
  const offset = (partNumber - 1) * chunk;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= total)
    throw new MediaError('MEDIA.VIDEO_PART');
  return { partNumber, offset, bytes: Math.min(chunk, total - offset) };
}

interface Target {
  asset_id: string;
  declared_bytes: number;
  declared_content_type: string;
  opened_at: Date;
  lifetime_seconds: number;
}

export type Multipart = ReturnType<typeof multipart>;

export function multipart(Bucket: string, client: S3Client, signer: S3Client) {
  const key = (asset: string) => 'quarantine/' + asset;
  // S3 is the durable record of an unfinished transfer. Never accept a bucket,
  // key, multipart ID, size or ETag from the browser at completion.
  async function active(Key: string) {
    const page = await client.send(new ListMultipartUploadsCommand({ Bucket, Prefix: Key }));
    if (page.IsTruncated) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    return (page.Uploads ?? [])
      .filter((item) => item.Key === Key)
      .map((item) => {
        if (!item.UploadId) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
        return item.UploadId;
      });
  }

  async function abort(asset: string) {
    const Key = key(asset);
    for (const UploadId of await active(Key)) {
      try {
        await client.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));
      } catch (error) {
        if (!(error instanceof S3ServiceException && error.name === 'NoSuchUpload')) throw error;
      }
    }
    if ((await active(Key)).length) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
  }

  async function sign(row: Target, partNumber: number) {
    const part = partRange(row.declared_bytes, partNumber);
    const Key = key(row.asset_id);
    const ids = await active(Key);
    if (ids.length > 1 || (ids.length === 0 && partNumber !== 1))
      throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    const UploadId =
      ids[0] ??
      (
        await client.send(
          new CreateMultipartUploadCommand({
            Bucket,
            Key,
            ContentType: row.declared_content_type,
          }),
        )
      ).UploadId;
    if (!UploadId) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    const url = await getSignedUrl(
      signer,
      new UploadPartCommand({
        Bucket,
        Key,
        UploadId,
        PartNumber: partNumber,
        ContentLength: part.bytes,
      }),
      {
        signingDate: row.opened_at,
        expiresIn: row.lifetime_seconds,
        signableHeaders: new Set(['content-length']),
      },
    );
    return { ...part, url };
  }

  async function complete(row: Target) {
    const Key = key(row.asset_id);
    const ids = await active(Key);
    const UploadId = ids[0];
    if (ids.length !== 1 || !UploadId) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    const list = await client.send(new ListPartsCommand({ Bucket, Key, UploadId }));
    const expected = Math.ceil(row.declared_bytes / chunk);
    if (list.IsTruncated || list.Parts?.length !== expected)
      throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
    const Parts = list.Parts.map(({ PartNumber, ETag, Size }, index) => {
      if (
        PartNumber !== index + 1 ||
        !ETag ||
        Size !== partRange(row.declared_bytes, index + 1).bytes
      )
        throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
      return { PartNumber, ETag };
    });
    await client.send(
      new CompleteMultipartUploadCommand({
        Bucket,
        Key,
        UploadId,
        MultipartUpload: { Parts },
        IfNoneMatch: '*',
      }),
    );
  }
  return { abort, sign, complete };
}
