import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { isUuid } from '@kalakar/ids';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MediaError } from '../domain/errors.js';

export interface Stored {
  readonly version?: string;
  readonly bytes: number;
  readonly contentType: string;
  readonly metadata: Readonly<Record<string, string>>;
}

/**
 * The media bucket (DM-15 §07): sanitised masters at master/<id> and variants at
 * variant/<id>/<profile>.<format>, private and versioned; public copies at pub/<id>/, the only path
 * the CDN serves. Nothing but a public copy can be removed, and only to unpublish it: a removal in
 * a versioned bucket keeps the version. Only the erasure executor may destroy a binary.
 */
export interface Library {
  readonly put: (
    key: string,
    body: Buffer,
    contentType: string,
    metadata?: Readonly<Record<string, string>>,
  ) => Promise<void>;
  /** Only the current private HD rendition, if still the exact version offered for review. */
  readonly reviewRange: (
    asset: string,
    version: string,
    size: number,
    start: number,
    end: number,
  ) => Promise<Buffer | null>;
  readonly range: (key: string, start: number, end: number) => Promise<Buffer | null>;
  readonly get: (key: string) => Promise<Buffer | null>;
  readonly head: (key: string) => Promise<Stored | null>;
  /** Copies a private variant to its public path. */
  readonly publish: (from: string, to: string) => Promise<void>;
  /** Takes a public copy away. Refuses any key outside pub/. */
  readonly unpublish: (key: string) => Promise<void>;
  /** A signed link that reads one private object for a while, for a reviewer. */
  readonly signGet: (key: string, seconds: number) => Promise<string>;
  readonly check: () => Promise<void>;
  readonly close: () => void;
}

/** `links` signs the links a browser opens; by default the same storage address as the rest. */
export function library(
  bucket: string,
  configuration: S3ClientConfig,
  links: S3ClientConfig = configuration,
): Library {
  const client = new S3Client({ ...configuration, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const signer =
    links === configuration
      ? client
      : new S3Client({ ...links, requestChecksumCalculation: 'WHEN_REQUIRED' });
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
    async reviewRange(asset, version, size, start, end) {
      if (
        !isUuid(asset) ||
        !version ||
        version === 'null' ||
        !Number.isSafeInteger(size) ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        start > end ||
        end >= size
      )
        return null;
      const range = String(start) + '-' + String(end);
      try {
        // Never ask for a historical object. A replacement or delete must invalidate the ticket.
        const result = await client.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: 'variant/' + asset + '/720p.mp4',
            Range: 'bytes=' + range,
          }),
        );
        if (
          result.VersionId !== version ||
          result.ContentType !== 'video/mp4' ||
          result.ContentLength !== end - start + 1 ||
          result.ContentRange !== 'bytes ' + range + '/' + String(size)
        ) {
          await result.Body?.transformToWebStream().cancel();
          return null;
        }
        return Buffer.from((await result.Body?.transformToByteArray()) ?? []);
      } catch (error) {
        if (
          missing(error) ||
          (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 416)
        )
          return null;
        throw error;
      }
    },
    async range(key, start, end) {
      if (
        !key.startsWith('pub/') ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start
      )
        return null;
      try {
        const result = await client.send(
          new GetObjectCommand({
            Bucket: bucket,
            Key: key,
            Range: 'bytes=' + String(start) + '-' + String(end),
          }),
        );
        if (
          result.ContentLength !== end - start + 1 ||
          !result.ContentRange?.startsWith('bytes ' + String(start) + '-' + String(end) + '/')
        ) {
          await result.Body?.transformToWebStream().cancel();
          return null;
        }
        return Buffer.from((await result.Body?.transformToByteArray()) ?? []);
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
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
          ...(result.VersionId && { version: result.VersionId }),
          metadata: result.Metadata ?? {},
        };
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    async publish(from, to) {
      if (!from.startsWith('variant/') || !to.startsWith('pub/')) {
        throw new MediaError('MEDIA.NOT_A_PUBLIC_PATH');
      }
      await client.send(
        new CopyObjectCommand({ Bucket: bucket, Key: to, CopySource: `${bucket}/${from}` }),
      );
    },
    async unpublish(key) {
      if (!key.startsWith('pub/')) throw new MediaError('MEDIA.NOT_A_PUBLIC_PATH');
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    signGet: (key, seconds) =>
      getSignedUrl(signer, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: seconds,
      }),
    /** Versioned, so that a master survives a mistake (DM-15 §07, recovery class D). */
    async check() {
      const versioning = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (versioning.Status !== 'Enabled') throw new MediaError('MEDIA.LIBRARY_NOT_VERSIONED');
    },
    close() {
      client.destroy();
      if (signer !== client) signer.destroy();
    },
  };
}
