import {
  environment,
  videoUploadCommand,
  type MediaContract,
  type VideoUploadCommand,
  type VideoUploadResult,
} from '@kalakar/contracts';
import { newId, newUuidV7, toDisplayId } from '@kalakar/ids';
import type { ClientSession, ServiceMongo } from '@kalakar/mongo';
import {
  authorise,
  systemAuthority,
  type Authority,
  type AccessContract,
} from '@kalakar/permissions';
import { MediaError } from '../domain/errors.js';
import { writeMediaAudit } from '../events/audit-actions.js';
import type { quarantine } from '../infrastructure/quarantine.js';
import { ruleInForce, type VideoLimits } from './intake-rules.js';
import { uploadState, type UploadSession } from './uploads.js';

type Open = Extract<VideoUploadCommand, { action: 'open' }>;
export type VideoSession = Omit<UploadSession, 'usage' | 'declared_content_type' | 'media_kind'> & {
  media_kind: 'video';
  usage: Open['usage'];
  declared_content_type: Open['contentType'];
  video: VideoLimits;
};
const scope = { media_kind: 'video', is_synthetic: true, fence_id: { $exists: false } } as const;

export function videoTestMode(env: Readonly<Record<string, string | undefined>>) {
  return environment(env) === 'test' && !!env['MEDIA_S3_ENDPOINT']?.trim();
}

function result(
  row: VideoSession,
  state: VideoUploadResult['state'] = row.state,
  part: VideoUploadResult['part'] = null,
): VideoUploadResult {
  return { ...uploadState(row), state, part };
}

interface Options {
  mongo: ServiceMongo;
  storage: ReturnType<typeof quarantine>;
  access: () => AccessContract;
  enabled: boolean;
  clock?: () => Date;
}

// Only the isolated, single-host test stack may exercise the transfer. Persist
// sessions in Media and discover unfinished parts at S3 on every retry.
export function videoUploads({
  mongo,
  storage,
  access,
  enabled,
  clock = () => new Date(),
}: Options): Pick<MediaContract, 'videoUpload'> & { expireVideos: () => Promise<void> } {
  const { db } = mongo;
  const sessions = db.collection<VideoSession>('upload_session');
  const consent = db.collection<{ _id: string; decision: string; updated_at: Date }>(
    'likeness_consent',
  );
  const running = new Map<string, Promise<void>>();
  async function serial<T>(id: string, task: () => Promise<T>) {
    const next = (running.get(id) ?? Promise.resolve()).then(task);
    const done = next.then(
      () => undefined,
      () => undefined,
    );
    running.set(id, done);
    try {
      return await next;
    } finally {
      if (running.get(id) === done) running.delete(id);
    }
  }

  async function permitted(row: VideoSession, session?: ClientSession) {
    if (!row.depicts_person) return row.likeness_principal_id === undefined;
    if (!row.likeness_principal_id) return false;
    // A grant restored after a withdrawal must start a fresh upload.
    return !!(await consent.findOne(
      { _id: row.likeness_principal_id, decision: 'granted', updated_at: { $lte: row.opened_at } },
      session ? { session } : {},
    ));
  }

  async function open(input: Open, authority: Authority) {
    if (
      input.depictsPerson !== (input.likenessPrincipalId !== undefined) ||
      (input.usage === 'artisan_at_work' && !input.depictsPerson)
    )
      throw new MediaError('MEDIA.BAD_LIKENESS');
    const now = clock();
    const rule = await ruleInForce(db, now, true);
    if (!rule?.video || rule.requested_by === rule.approved_by)
      throw new MediaError('MEDIA.VIDEO_DISABLED');
    if (input.bytes > rule.video.max_bytes) throw new MediaError('MEDIA.SIZE_EXCEEDED');
    const lifetime = rule.upload.session_lifetime_seconds;
    const row: VideoSession = {
      _id: input.uploadId,
      asset_id: newUuidV7(now),
      usage: input.usage,
      media_kind: 'video',
      subject_kind: input.usage === 'artisan_at_work' ? 'artisan' : 'piece',
      subject_id: input.subjectId,
      depicts_person: input.depictsPerson,
      ...(input.likenessPrincipalId && { likeness_principal_id: input.likenessPrincipalId }),
      uploaded_by: authority.context.actor,
      declared_content_type: input.contentType,
      declared_bytes: input.bytes,
      rule_version: rule.version,
      max_bytes: rule.video.max_bytes,
      video: rule.video,
      lifetime_seconds: lifetime,
      state: 'open',
      opened_at: now,
      expires_at: new Date(now.getTime() + lifetime * 1000),
      version: 1,
      is_synthetic: true,
    };
    await mongo.transaction(async (session) => {
      if (!(await permitted(row, session))) throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
      await sessions.insertOne(row, { session });
      await writeMediaAudit(db, session, {
        ...authority,
        entityType: 'media_upload_session',
        entityId: row._id,
        action: 'video_opened',
        change: {
          kind: 'create',
          after: { state: 'open', usage: row.usage, rule_version: String(row.rule_version) },
        },
      });
    });
    return row;
  }

  async function current(id: string, authority: Authority) {
    const row = await sessions.findOne({ ...scope, _id: id, uploaded_by: authority.context.actor });
    if (!row) throw new MediaError('MEDIA.UNKNOWN_UPLOAD');
    return row;
  }

  async function record(row: VideoSession, authority: Authority, state: 'expired' | 'received') {
    await mongo.transaction(async (session) => {
      const now = clock();
      if (state === 'received') {
        if (now >= row.expires_at) throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
        if (!(await permitted(row, session))) throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
      }
      const dates =
        state === 'received'
          ? { received_at: now }
          : { expired_at: now, reason_code: 'MEDIA.SESSION_EXPIRED' as const };
      const write = await sessions.updateOne(
        { ...scope, _id: row._id, version: row.version, state: 'open' },
        { $set: { state, ...dates }, $inc: { version: 1 } },
        { session },
      );
      if (write.modifiedCount !== 1) throw new MediaError('MEDIA.UNKNOWN_UPLOAD');
      if (state === 'received') {
        await db.collection<{ _id: string; [key: string]: unknown }>('asset').insertOne(
          {
            _id: row.asset_id,
            upload_session_id: row._id,
            usage: row.usage,
            media_kind: 'video',
            subject_kind: row.subject_kind,
            subject_id: row.subject_id,
            depicts_person: row.depicts_person,
            ...(row.likeness_principal_id && { likeness_principal_id: row.likeness_principal_id }),
            uploaded_by: row.uploaded_by,
            rule_version: row.rule_version,
            is_synthetic: true,
            state,
            received_at: now,
            version: 1,
            created_at: now,
            updated_at: now,
          },
          { session },
        );
      }
      await writeMediaAudit(db, session, {
        ...authority,
        entityType: 'media_upload_session',
        entityId: row._id,
        action: state === 'received' ? 'video_received' : 'video_expired',
        change: { kind: 'update', before: { state: 'open' }, after: { state } },
      });
    });
    return result(row, state);
  }

  // DM-15 allows expiry only after the pinned deadline. An empty stop marker
  // keeps cancellation durable until then, even across a restart.
  async function cancel(row: VideoSession) {
    await storage.multipart.abort(row.asset_id);
    await storage.purge(row.asset_id, { outcome: 'MEDIA.UPLOAD_CANCELLED', purgedAt: clock() });
    return result(row, 'cancelled');
  }
  async function expire(row: VideoSession, authority: Authority) {
    await storage.multipart.abort(row.asset_id);
    await storage.remove(row.asset_id);
    return record(row, authority, 'expired');
  }

  return {
    async videoUpload(caller, proposed) {
      const input = videoUploadCommand.parse(proposed);
      const authority = await authorise(access(), { caller, permission: 'media.upload' });
      if (!enabled || !authority.context.isSynthetic) throw new MediaError('MEDIA.VIDEO_DISABLED');
      return serial(input.uploadId, async () => {
        if (
          input.action === 'open' &&
          !(await sessions.findOne({ _id: input.uploadId }, { projection: { _id: 1 } }))
        )
          return result(await open(input, authority));
        const row = await current(input.uploadId, authority);
        if (
          input.action === 'open' &&
          (row.usage !== input.usage ||
            row.subject_id !== input.subjectId ||
            row.declared_bytes !== input.bytes ||
            row.declared_content_type !== input.contentType ||
            row.depicts_person !== input.depictsPerson ||
            row.likeness_principal_id !== input.likenessPrincipalId)
        )
          throw new MediaError('MEDIA.UPLOAD_CONFLICT');
        if (row.state !== 'open') return result(row);
        if (clock() >= row.expires_at) return expire(row, authority);
        if (input.action === 'abort') return cancel(row);
        // Re-read the effective version at opening. A newer rule cannot change
        // a transfer that already started, and a corrupt pin cannot sign a URL.
        const pinned = await ruleInForce(db, row.opened_at, true);
        if (
          !pinned?.video ||
          pinned.version !== row.rule_version ||
          pinned.upload.session_lifetime_seconds !== row.lifetime_seconds ||
          pinned.video.max_bytes !== row.max_bytes ||
          pinned.video.max_duration_ms !== row.video.max_duration_ms ||
          pinned.video.min_short_edge_px !== row.video.min_short_edge_px ||
          pinned.video.detector_version !== row.video.detector_version
        )
          throw new MediaError('MEDIA.VIDEO_DISABLED');
        if (!(await permitted(row))) {
          await cancel(row);
          throw new MediaError('MEDIA.LIKENESS_NOT_CONSENTED');
        }
        let file = await storage.inspect(row.asset_id);
        if (file?.bytes === 0) return result(row, 'cancelled');
        if (input.action === 'open') return result(row);
        if (input.action === 'part' && !file) {
          const part = await storage.multipart.sign(row, input.partNumber);
          const live = await current(row._id, authority);
          if (clock() >= live.expires_at) return expire(live, authority);
          if (!(await permitted(live))) return cancel(live);
          return result(live, 'open', part);
        }
        if (!file) {
          await storage.multipart.complete(row);
          file = await storage.inspect(row.asset_id);
        }
        if (
          file?.bytes !== row.declared_bytes ||
          file.bytes > row.max_bytes ||
          file.contentType !== row.declared_content_type ||
          file.receivedAt > row.expires_at
        )
          throw new MediaError('MEDIA.VIDEO_INCOMPLETE');
        if (clock() >= row.expires_at) return expire(row, authority);
        return record(row, authority, 'received');
      });
    },
    async expireVideos() {
      if (!enabled) return;
      let failed = 0;
      for await (const item of sessions.find({
        ...scope,
        state: 'open',
        expires_at: { $lte: clock() },
      })) {
        try {
          await serial(item._id, async () => {
            const row = await sessions.findOne({ ...scope, _id: item._id, state: 'open' });
            if (!row) return;
            await expire(
              row,
              systemAuthority('system:media.upload_expiry', 'media.upload.expire', {
                correlationId: toDisplayId('req', newId('req')),
                isSynthetic: true,
              }),
            );
          });
        } catch {
          failed++;
        }
      }
      if (failed) throw new MediaError('MEDIA.EXPIRY_INCOMPLETE');
    },
  };
}
