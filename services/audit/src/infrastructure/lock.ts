import { Readable } from 'node:stream';
import {
  GetObjectLockConfigurationCommand,
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { environment, type ModuleContext } from '@kalakar/contracts';

type Env = ModuleContext['env'];
interface Digest {
  day: string;
  root: string;
  count: string;
}

export function lockedStore(env: Env) {
  const bucket = env['AUDIT_LOCK_BUCKET'];
  const region = env['AUDIT_LOCK_REGION'];
  const days = Number(env['AUDIT_LOCK_DAYS']);
  const local = env['AUDIT_LOCK_ENDPOINT'];
  const prod = environment(env) === 'production';
  if (
    !bucket ||
    !region ||
    !Number.isSafeInteger(days) ||
    days <= 7 * 365 + 2 ||
    !Number.isFinite(new Date(Date.now() + days * 86400000).getTime())
  )
    throw new Error('Missing audit retention configuration');
  if (prod && local !== undefined) throw new Error('No production audit endpoint override');
  const client = new S3Client(
    prod
      ? { region, ignoreConfiguredEndpointUrls: true }
      : {
          region,
          endpoint: localEndpoint(local),
          forcePathStyle: true,
          credentials: localCredentials(env),
        },
  );

  async function check() {
    const state = await client.send(new GetObjectLockConfigurationCommand({ Bucket: bucket }));
    if (state.ObjectLockConfiguration?.ObjectLockEnabled !== 'Enabled')
      throw new Error('Object lock not enabled');
  }

  async function version(Key: string): Promise<string | undefined> {
    const page = await client.send(new ListObjectVersionsCommand({ Bucket: bucket, Prefix: Key }));
    const versions = page.Versions?.filter((item) => item.Key === Key) ?? [];
    if (
      page.IsTruncated ||
      page.DeleteMarkers?.some((item) => item.Key === Key) ||
      versions.length > 1
    )
      throw new Error('Ambiguous audit evidence');
    if (versions.length === 0) return undefined;
    const entry = versions[0];
    if (!entry?.IsLatest || !entry.VersionId || entry.VersionId === 'null')
      throw new Error('Unversioned audit evidence');
    return entry.VersionId;
  }

  async function confirm(digest: Digest, indexed: string | undefined, probe = false) {
    const Key = 'audit_record/' + digest.day + '.json';
    const Body = JSON.stringify({
      table: 'audit_record',
      day: digest.day,
      count: digest.count,
      algorithm: 'sha256-rfc6962',
      root: digest.root,
    });
    const minimum = new Date(digest.day + 'T18:30:00.000Z');
    minimum.setUTCDate(minimum.getUTCDate() + days);

    let id = await version(Key);
    if (indexed !== undefined && indexed !== id)
      throw new Error('Audit version missing or changed');
    if (!id || probe) {
      const until = new Date();
      until.setUTCDate(until.getUTCDate() + days);
      const request = new PutObjectCommand({
        Bucket: bucket,
        Key,
        Body,
        IfNoneMatch: '*',
        ContentType: 'application/json',
        ChecksumAlgorithm: 'SHA256',
        ObjectLockMode: 'COMPLIANCE',
        ObjectLockRetainUntilDate: until,
      });
      if (probe) {
        if (!indexed) throw new Error('Missing probe version');
        try {
          await client.send(request);
          throw new Error('Audit conditional write accepted');
        } catch (error) {
          if (!(error instanceof S3ServiceException && error.$metadata.httpStatusCode === 412))
            throw error;
        }
      } else {
        const put = await client.send(request);
        id = put.VersionId;
        if (!id || id !== (await version(Key))) throw new Error('Missing audit object version');
      }
    }
    if (!id) throw new Error('Version required');
    const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key, VersionId: id }));
    if (
      object.VersionId !== id ||
      object.ContentLength !== Buffer.byteLength(Body) ||
      object.ObjectLockMode !== 'COMPLIANCE' ||
      !object.ObjectLockRetainUntilDate ||
      !(object.ObjectLockRetainUntilDate >= minimum)
    ) {
      if (object.Body instanceof Readable) object.Body.destroy();
      throw new Error('Audit evidence unprotected');
    }
    if ((await object.Body?.transformToString()) !== Body) throw new Error('Audit object mismatch');
    return id;
  }
  return {
    check,
    confirm,
    close: () => {
      client.destroy();
    },
  };
}

function localEndpoint(value: string | undefined) {
  if (!value || !/^http:\/\/(127\.0\.0\.1|localhost|minio):[0-9]+$/.test(value))
    throw new Error('Local audit store required');
  return value;
}
function localCredentials(env: Env) {
  const accessKeyId = env['AUDIT_LOCK_KEY'],
    secretAccessKey = env['AUDIT_LOCK_SECRET'];
  if (!accessKeyId || !secretAccessKey) throw new Error('Missing local audit credentials');
  return { accessKeyId, secretAccessKey };
}
