import {
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ArtisanError } from '../domain/errors.js';

/**
 * Signed agreements, in a private bucket of their own (decision 0044): Artisan's alone, never
 * Media's. A scan's key names the artisan and the agreement by ID, nothing of the person.
 */
export interface ScanStore {
  readonly bucket: string;
  /** A link the console's browser can PUT one scan to, once: an existing key is refused. */
  readonly signUpload: (target: {
    readonly key: string;
    readonly bytes: number;
    readonly contentType: string;
    readonly at: Date;
    readonly lifetimeSeconds: number;
  }) => Promise<string>;
  /** Whether the scan is there, and what it is. */
  readonly inspect: (
    key: string,
  ) => Promise<{ readonly bytes: number; readonly contentType: string } | null>;
  /** A link that opens one scan, briefly. */
  readonly signOpen: (target: {
    readonly key: string;
    readonly at: Date;
    readonly lifetimeSeconds: number;
  }) => Promise<string>;
  readonly check: () => Promise<void>;
  readonly close: () => void;
}

/** `links` signs the links a browser opens; by default the same storage address as the rest. */
export function scanStore(
  bucket: string,
  configuration: S3ClientConfig,
  links: S3ClientConfig = configuration,
): ScanStore {
  const client = new S3Client({ ...configuration, requestChecksumCalculation: 'WHEN_REQUIRED' });
  const signer =
    links === configuration
      ? client
      : new S3Client({ ...links, requestChecksumCalculation: 'WHEN_REQUIRED' });
  return {
    bucket,
    signUpload: ({ key, bytes, contentType, at, lifetimeSeconds }) =>
      getSignedUrl(
        signer,
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          ContentLength: bytes,
          ContentType: contentType,
          IfNoneMatch: '*',
        }),
        {
          expiresIn: lifetimeSeconds,
          signingDate: at,
          signableHeaders: new Set(['content-length', 'content-type', 'if-none-match']),
        },
      ),
    async inspect(key) {
      try {
        const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { bytes: head.ContentLength ?? 0, contentType: head.ContentType ?? '' };
      } catch (error) {
        if (error instanceof S3ServiceException && error.$metadata.httpStatusCode === 404)
          return null;
        throw error;
      }
    },
    signOpen: ({ key, at, lifetimeSeconds }) =>
      getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket: bucket,
          Key: key,
          // Shown in the browser, never kept by a cache on the way.
          ResponseContentDisposition: 'inline',
          ResponseCacheControl: 'no-store',
        }),
        { expiresIn: lifetimeSeconds, signingDate: at },
      ),
    async check() {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    },
    close() {
      client.destroy();
      if (signer !== client) signer.destroy();
    },
  };
}

/**
 * The bucket from the environment, or null when signed agreements are not stored here (the health
 * page says so). Never one of Media's buckets, and a development endpoint never in production.
 */
export function scanStoreFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  production: boolean,
): ScanStore | null {
  const bucket = env['ARTISAN_AGREEMENT_BUCKET']?.trim();
  if (!bucket) return null;
  if ([env['MEDIA_QUARANTINE_BUCKET']?.trim(), env['MEDIA_BUCKET']?.trim()].includes(bucket)) {
    throw new ArtisanError('ARTISAN.AGREEMENT_BUCKET_NOT_SEPARATE');
  }
  const region = env['ARTISAN_S3_REGION']?.trim();
  if (!region) throw new ArtisanError('ARTISAN.AGREEMENT_STORAGE_NOT_CONFIGURED');
  const endpoint = env['ARTISAN_S3_ENDPOINT']?.trim();
  // Development only: the address written into the links a browser opens, when Artisan reaches
  // storage by another, as compose's `minio:9000` (decision 0095).
  const linkEndpoint = env['ARTISAN_S3_LINK_ENDPOINT']?.trim();
  if (!endpoint) {
    if (linkEndpoint) throw new ArtisanError('ARTISAN.AGREEMENT_STORAGE_ENDPOINT_REFUSED');
    return scanStore(bucket, { region });
  }
  if (production) throw new ArtisanError('ARTISAN.AGREEMENT_STORAGE_ENDPOINT_REFUSED');
  const accessKeyId = env['ARTISAN_S3_ACCESS_KEY_ID'];
  const secretAccessKey = env['ARTISAN_S3_SECRET_ACCESS_KEY'];
  if (!accessKeyId || !secretAccessKey)
    throw new ArtisanError('ARTISAN.AGREEMENT_STORAGE_NOT_CONFIGURED');
  const configuration = {
    region,
    endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  };
  return scanStore(
    bucket,
    configuration,
    linkEndpoint ? { ...configuration, endpoint: linkEndpoint } : configuration,
  );
}
