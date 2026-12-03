import {
  GetBucketVersioningCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MediaError } from '../domain/errors.js';

export interface QuarantineFile {
  readonly bytes: number;
  readonly contentType: string;
  readonly receivedAt: Date;
}

interface UploadTarget {
  readonly assetId: string;
  readonly bytes: number;
  readonly contentType: string;
  readonly openedAt: Date;
  readonly lifetimeSeconds: number;
}

export interface Quarantine {
  readonly sign: (target: UploadTarget) => Promise<string>;
  readonly inspect: (assetId: string) => Promise<QuarantineFile | null>;
  readonly check: () => Promise<void>;
  readonly close: () => void;
}

export function quarantine(bucket: string, configuration: S3ClientConfig): Quarantine {
  const client = new S3Client({ ...configuration, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const key = (assetId: string) => 'quarantine/' + assetId;
  return {
    sign: (target) =>
      getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key(target.assetId),
          ContentLength: target.bytes,
          ContentType: target.contentType,
          IfNoneMatch: '*',
        }),
        {
          expiresIn: target.lifetimeSeconds,
          signingDate: target.openedAt,
          signableHeaders: new Set(['content-length', 'content-type', 'if-none-match']),
        },
      ),
    async inspect(assetId) {
      try {
        const result = await client.send(
          new HeadObjectCommand({ Bucket: bucket, Key: key(assetId) }),
        );
        if (
          result.ContentType === undefined ||
          result.ContentLength === undefined ||
          result.LastModified === undefined
        ) {
          throw new MediaError('MEDIA.STORAGE_METADATA_MISSING');
        }
        return {
          bytes: result.ContentLength,
          contentType: result.ContentType,
          receivedAt: result.LastModified,
        };
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
          return null;
        throw error;
      }
    },
    async check() {
      const versioning = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (versioning.Status !== undefined) throw new MediaError('MEDIA.QUARANTINE_VERSIONED');
    },
    close() {
      client.destroy();
    },
  };
}
