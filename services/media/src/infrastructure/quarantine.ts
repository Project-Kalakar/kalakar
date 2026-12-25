import {
  DeleteObjectCommand,
  GetBucketVersioningCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { multipart, type Multipart } from './multipart.js';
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

/**
 * What the pipeline decided about a raw upload, written onto the empty file that replaces it: the
 * purge and its record are one write, so a crash before the database hears of it loses nothing.
 */
export interface Verdict {
  readonly outcome: 'clean' | `MEDIA.${string}`;
  readonly purgedAt: Date;
  /** Clean only. */
  readonly arrivedWithLocation?: boolean;
  readonly verifiedAt?: Date;
  readonly stripperVersion?: string;
}

export type Held =
  | { readonly kind: 'raw'; readonly body: Buffer }
  | { readonly kind: 'purged'; readonly verdict: Verdict };

export interface Quarantine {
  readonly sign: (target: UploadTarget) => Promise<string>;
  readonly inspect: (assetId: string) => Promise<QuarantineFile | null>;
  readonly check: () => Promise<void>;
  readonly close: () => void;
}

/** What the intake pipeline does in the quarantine (checklist 1.32). */
export interface QuarantineIntake {
  /** The raw upload, or the verdict that replaced it; null when the key holds nothing. */
  readonly read: (assetId: string) => Promise<Held | null>;
  /**
   * Overwrites the raw upload with an empty file. Deleting it would free its key while the signed
   * link may still write there; the link's If-None-Match refuses a key that exists.
   */
  readonly purge: (assetId: string, verdict: Verdict) => Promise<void>;
  /** Every key under quarantine/, by asset. */
  readonly list: () => Promise<string[]>;
  /** Only once the upload's signed link has died. */
  readonly remove: (assetId: string) => Promise<void>;
}

/** `links` signs the upload links a browser opens; by default the same storage address as the rest. */
export function quarantine(
  bucket: string,
  configuration: S3ClientConfig,
  links: S3ClientConfig = configuration,
): Quarantine & QuarantineIntake & { multipart: Multipart } {
  const client = new S3Client({ ...configuration, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const signer =
    links === configuration
      ? client
      : new S3Client({ ...links, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const key = (assetId: string) => 'quarantine/' + assetId;
  return {
    multipart: multipart(bucket, client, signer),
    sign: (target) =>
      getSignedUrl(
        signer,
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
    async read(assetId) {
      try {
        const result = await client.send(
          new GetObjectCommand({ Bucket: bucket, Key: key(assetId) }),
        );
        const body = Buffer.from((await result.Body?.transformToByteArray()) ?? []);
        const metadata = result.Metadata ?? {};
        const outcome = metadata['kalakar-outcome'];
        if (body.length > 0 || outcome === undefined) return { kind: 'raw', body };
        return { kind: 'purged', verdict: verdictOf(outcome, metadata) };
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
          return null;
        throw error;
      }
    },
    async purge(assetId, verdict) {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key(assetId),
          Body: new Uint8Array(0),
          ContentType: 'application/octet-stream',
          Metadata: {
            'kalakar-outcome': verdict.outcome,
            'kalakar-purged-at': verdict.purgedAt.toISOString(),
            ...(verdict.arrivedWithLocation === undefined
              ? {}
              : { 'kalakar-location': String(verdict.arrivedWithLocation) }),
            ...(verdict.verifiedAt === undefined
              ? {}
              : { 'kalakar-verified-at': verdict.verifiedAt.toISOString() }),
            ...(verdict.stripperVersion === undefined
              ? {}
              : { 'kalakar-stripper': verdict.stripperVersion }),
          },
        }),
      );
    },
    async list() {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({
            Bucket: bucket,
            Prefix: 'quarantine/',
            ContinuationToken: token,
          }),
        );
        for (const { Key } of page.Contents ?? []) {
          if (Key !== undefined) keys.push(Key.slice('quarantine/'.length));
        }
        token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
      } while (token !== undefined);
      return keys;
    },
    async remove(assetId) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key(assetId) }));
    },
    async check() {
      const versioning = await client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
      if (versioning.Status !== undefined) throw new MediaError('MEDIA.QUARANTINE_VERSIONED');
    },
    close() {
      client.destroy();
      if (signer !== client) signer.destroy();
    },
  };
}

function verdictOf(outcome: string, metadata: Record<string, string>): Verdict {
  const purgedAt = new Date(metadata['kalakar-purged-at'] ?? Number.NaN);
  if (Number.isNaN(purgedAt.getTime()) || !/^(clean|MEDIA\.[A-Z_]+)$/.test(outcome)) {
    throw new MediaError('MEDIA.VERDICT_UNREADABLE');
  }
  if (outcome !== 'clean') return { outcome: outcome as Verdict['outcome'], purgedAt };
  const verifiedAt = new Date(metadata['kalakar-verified-at'] ?? Number.NaN);
  const location = metadata['kalakar-location'];
  const stripperVersion = metadata['kalakar-stripper'];
  if (
    Number.isNaN(verifiedAt.getTime()) ||
    (location !== 'true' && location !== 'false') ||
    stripperVersion === undefined
  ) {
    throw new MediaError('MEDIA.VERDICT_UNREADABLE');
  }
  return {
    outcome,
    purgedAt,
    verifiedAt,
    stripperVersion,
    arrivedWithLocation: location === 'true',
  };
}
