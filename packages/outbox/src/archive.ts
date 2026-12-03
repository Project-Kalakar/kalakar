import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  NotFound,
  NoSuchKey,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { archivedForm, type Envelope } from '@kalakar/events';

/** Where every delivered event is kept, for good (plan §B9), but for what a person may take back. */
export interface EventArchive {
  /** Adds the events that are not there yet. Safe to call again with the same events. */
  readonly append: (topic: string, events: readonly Envelope[]) => Promise<void>;
}

/** The archive on S3, with what a host needs to run it. */
export interface S3Archive extends EventArchive {
  /** Resolves when the bucket can be reached. */
  readonly check: () => Promise<void>;
  /** Development only; in production the bucket is made with its retention settings. */
  readonly createBucketIfMissing: () => Promise<void>;
  readonly close: () => void;
}

export interface S3ArchiveConfig {
  readonly bucket: string;
  readonly region: string;
  readonly endpoint?: string;
  readonly credentials?: { readonly accessKeyId: string; readonly secretAccessKey: string };
}

const MAX_CONFLICTS = 5;
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;

/** The India calendar day of an instant; India has a fixed offset (DM-00 §07). */
export function istDay(instant: string): string {
  return new Date(Date.parse(instant) + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function archiveKey(topic: string, day: string): string {
  return `archive/${topic}/${day}.jsonl`;
}

/**
 * The archive on S3 (MinIO in development): one JSONL object per topic per India day,
 * `archive/<topic>/<YYYY-MM-DD>.jsonl`, by the day of `recorded_at`, which never changes.
 *
 * S3 cannot append, so the day's object is read and written back with the new lines. The write
 * is conditional on the object being as read (or still absent), so two writers cannot lose each
 * other's lines: the loser reads again. An event already there is not added twice. Nothing here
 * can delete.
 */
export function s3Archive(config: S3ArchiveConfig): S3Archive {
  const s3 = new S3Client({
    region: config.region,
    ...(config.endpoint === undefined ? {} : { endpoint: config.endpoint, forcePathStyle: true }),
    ...(config.credentials === undefined ? {} : { credentials: { ...config.credentials } }),
  });

  async function read(key: string): Promise<{ body: string; etag: string } | undefined> {
    try {
      const found = await s3.send(new GetObjectCommand({ Bucket: config.bucket, Key: key }));
      if (found.Body === undefined || found.ETag === undefined) {
        throw new Error(`archive object without a body: ${key}`);
      }
      return { body: await found.Body.transformToString('utf-8'), etag: found.ETag };
    } catch (error) {
      if (error instanceof NoSuchKey) return undefined;
      throw error;
    }
  }

  async function appendDay(key: string, events: readonly Envelope[]): Promise<void> {
    for (let attempt = 1; ; attempt += 1) {
      const current = await read(key);
      const body = merge(current?.body ?? '', events);
      if (body === current?.body) return;
      try {
        await s3.send(
          new PutObjectCommand({
            Bucket: config.bucket,
            Key: key,
            Body: body,
            ContentType: 'application/x-ndjson',
            ...(current === undefined ? { IfNoneMatch: '*' } : { IfMatch: current.etag }),
          }),
        );
        return;
      } catch (error) {
        if (!changedUnderneath(error) || attempt === MAX_CONFLICTS) throw error;
      }
    }
  }

  return {
    async append(topic, events) {
      const days = Map.groupBy(events, (event) => istDay(event.recorded_at));
      for (const [day, ofDay] of days) await appendDay(archiveKey(topic, day), ofDay);
    },
    async check() {
      await s3.send(new HeadBucketCommand({ Bucket: config.bucket }));
    },
    async createBucketIfMissing() {
      try {
        await s3.send(new HeadBucketCommand({ Bucket: config.bucket }));
      } catch (error) {
        if (!(error instanceof NotFound)) throw error;
        await s3.send(new CreateBucketCommand({ Bucket: config.bucket }));
      }
    },
    close() {
      s3.destroy();
    },
  };
}

/** The day's lines with the missing events added at the end, one JSON object per line. */
export function merge(body: string, events: readonly Envelope[]): string {
  const lines = body.split('\n').filter((line) => line !== '');
  const seen = new Set(lines.map(eventIdOf));
  let merged = body;
  if (merged !== '' && !merged.endsWith('\n')) merged += '\n';
  for (const event of events) {
    if (seen.has(event.event_id)) continue;
    seen.add(event.event_id);
    merged += `${JSON.stringify(archivedForm(event))}\n`;
  }
  return merged;
}

function eventIdOf(line: string): string {
  const parsed: unknown = JSON.parse(line);
  if (typeof parsed === 'object' && parsed !== null && 'event_id' in parsed) {
    if (typeof parsed.event_id === 'string') return parsed.event_id;
  }
  throw new Error('archive line without an event_id');
}

function changedUnderneath(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    (error.$metadata.httpStatusCode === 412 || error.$metadata.httpStatusCode === 409)
  );
}
