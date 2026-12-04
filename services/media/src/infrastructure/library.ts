import {
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { MediaError } from '../domain/errors.js';

export interface Stored {
  readonly bytes: number;
  readonly contentType: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * The media bucket (DM-15 §07): sanitised masters at master/<id> and variants at
 * variant/<id>/<profile>.<format>, private and versioned. It has no delete: only the erasure
 * executor may destroy a binary, and the running service is not it.
 */
export interface Library {
  readonly put: (
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: Readonly<Record<string, string>>,
  ) => Promise<void>;
  readonly get: (key: string) => Promise<Buffer | null>;
  readonly head: (key: string) => Promise<Stored | null>;
  readonly check: () => Promise<void>;
  readonly close: () => void;
}

export function library(bucket: string, configuration: S3ClientConfig): Library {
  const client = new S3Client({ ...configuration, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const missing = (error: unknown) =>
    error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404;
  return {
    async put(key, body, contentType, metadata = {}) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          Metadata: { ...metadata },
        }),
      );
    },
    async get(key) {
      try {
        const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return Buffer.from((await result.Body?.transformToByteArray()) ?? []);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async head(key) {
      try {
        const result = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        if (result.ContentLength === undefined || result.ContentType === undefined) {
          throw new MediaError('MEDIA.STORAGE_METADATA_MISSING');
        }
        return {
          bytes: result.ContentLength,
          contentType: result.ContentType,
          metadata: result.Metadata ?? {},
        };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    /** Versioned, so that a master survives a mistake (DM-15 §07, recovery class D). */
    async check() {
      const versioning = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (versioning.Status !== 'Enabled') throw new MediaError('MEDIA.LIBRARY_NOT_VERSIONED');
    },
    close() {
      client.destroy();
    },
  };
}
