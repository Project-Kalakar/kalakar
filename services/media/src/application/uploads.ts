import { imageScope } from './image-scope.js';
import {
  imageSubjects,
  mediaUploadRequest,
  type MediaContract,
  type MediaUploadRequest,
  type MediaUploadState,
  type MediaUploadTicket,
} from '@kalakar/contracts';
import { isUuidV7, newId, newUuidV7, toDisplayId, type Id } from '@kalakar/ids';
import type { ServiceMongo } from '@kalakar/mongo';
import {
  authorise,
  systemAuthority,
  type AccessContract,
  type Authority,
} from '@kalakar/permissions';
import { MediaError } from '../domain/errors.js';
import { writeMediaAudit } from '../events/audit-actions.js';
import type { Quarantine, QuarantineFile } from '../infrastructure/quarantine.js';
import { ruleInForce } from './intake-rules.js';

export interface UploadSession {
  _id: string;
  asset_id: string;
  usage: MediaUploadRequest['usage'];
  media_kind: 'image' | 'video' | 'document';
  fence_id?: string;
  subject_kind: (typeof imageSubjects)[keyof typeof imageSubjects];
  subject_id: string;
  depicts_person: boolean;
  likeness_principal_id?: string;
  uploaded_by: string;
  declared_content_type: MediaUploadRequest['contentType'];
  declared_bytes: number;
  rule_version: number;
  max_bytes: number;
  lifetime_seconds: number;
  state: MediaUploadState['state'];
  opened_at: Date;
  expires_at: Date;
  received_at?: Date;
  expired_at?: Date;
  reason_code?: 'MEDIA.SESSION_EXPIRED';
  version: number;
  is_synthetic: boolean;
}

interface UploadDeps {
  readonly mongo: ServiceMongo;
  readonly storage: Quarantine;
  readonly access: () => AccessContract;
}

type ReceivedAsset = Pick<
  UploadSession,
  | 'usage'
  | 'media_kind'
  | 'subject_kind'
  | 'subject_id'
  | 'depicts_person'
  | 'likeness_principal_id'
  | 'uploaded_by'
  | 'rule_version'
  | 'is_synthetic'
> & {
  _id: string;
  upload_session_id: string;
  state: 'received';
  received_at: Date;
  version: number;
  created_at: Date;
  updated_at: Date;
};

export function uploads({ mongo, storage, access }: UploadDeps): Pick<
  MediaContract,
  'openUpload' | 'confirmUpload'
> & {
  readonly expire: () => Promise<void>;
} {
  const { db } = mongo;
  const sessions = db.collection<UploadSession>('upload_session');

  async function reconcile(
    row: UploadSession,
    authority: Authority,
    now: Date,
  ): Promise<UploadSession> {
    if (row.state !== 'open') return row;
    const file = await storage.inspect(row.asset_id);
    const receivedAt = verifiedArrival(row, file);
    const overdue = now >= row.expires_at;
    if (receivedAt === null && !overdue) return row;
    const outcome =
      receivedAt === null
        ? {
            state: 'expired' as const,
            expired_at: now,
            reason_code: 'MEDIA.SESSION_EXPIRED' as const,
          }
        : { state: 'received' as const, received_at: receivedAt };
    return mongo.transaction(async (session) => {
      const changed = await sessions.updateOne(
        { ...imageScope, _id: row._id, state: 'open', version: row.version },
        { $set: outcome, $inc: { version: 1 } },
        { session },
      );
      if (changed.modifiedCount === 0) {
        const current = await sessions.findOne({ ...imageScope, _id: row._id }, { session });
        if (current === null) throw new MediaError('MEDIA.UNKNOWN_UPLOAD');
        return current;
      }
      if (receivedAt !== null) {
        const {
          asset_id,
          usage,
          media_kind,
          subject_kind,
          subject_id,
          depicts_person,
          likeness_principal_id,
          uploaded_by,
          rule_version,
          is_synthetic,
        } = row;
        await db.collection<ReceivedAsset>('asset').insertOne(
          {
            _id: asset_id,
            upload_session_id: row._id,
            usage,
            media_kind,
            subject_kind,
            subject_id,
            depicts_person,
            ...(likeness_principal_id === undefined ? {} : { likeness_principal_id }),
            uploaded_by,
            rule_version,
            is_synthetic,
            state: 'received',
            received_at: receivedAt,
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
        action: outcome.state,
        change: { kind: 'update', before: { state: 'open' }, after: { state: outcome.state } },
      });
      return { ...row, ...outcome, version: row.version + 1 };
    });
  }

  async function ticket(row: UploadSession): Promise<MediaUploadTicket> {
    const state = uploadState(row);
    if (state.state !== 'open') return { ...state, upload: null };
    const url = await storage.sign({
      assetId: row.asset_id,
      bytes: row.declared_bytes,
      contentType: row.declared_content_type,
      openedAt: row.opened_at,
      lifetimeSeconds: row.lifetime_seconds,
    });
    return {
      ...state,
      upload: { url, headers: { 'Content-Type': row.declared_content_type, 'If-None-Match': '*' } },
    };
  }

  return {
    async openUpload(caller, proposed) {
      const input = mediaUploadRequest.parse(proposed);
      if (
        input.depictsPerson !== (input.likenessPrincipalId !== undefined) ||
        (input.usage === 'artisan_portrait' && !input.depictsPerson)
      ) {
        throw new MediaError('MEDIA.BAD_LIKENESS');
      }
      const authority = await authorise(access(), { caller, permission: 'media.upload' });
      const now = new Date();
      const existing = await sessions.findOne({ _id: input.uploadId });
      if (existing !== null) {
        requireOwner(existing, authority);
        requireSameUpload(existing, input);
        return ticket(
          existing.expires_at <= now ? await reconcile(existing, authority, now) : existing,
        );
      }
      // Decision 0039: DM-15 watermarks every work-in-progress variant, and none has been chosen.
      if (input.usage === 'work_in_progress') throw new MediaError('MEDIA.WATERMARK_NOT_CHOSEN');
      const rule = await ruleInForce(db, now, authority.context.isSynthetic);
      if (rule === null) throw new MediaError('MEDIA.INTAKE_RULE_REQUIRED');
      if (input.bytes > rule.upload.max_image_bytes) throw new MediaError('MEDIA.SIZE_EXCEEDED');
      const lifetime = rule.upload.session_lifetime_seconds;
      const row: UploadSession = {
        _id: input.uploadId,
        asset_id: newUuidV7(now),
        usage: input.usage,
        media_kind: 'image',
        subject_kind: imageSubjects[input.usage],
        subject_id: input.subjectId,
        depicts_person: input.depictsPerson,
        ...(input.likenessPrincipalId === undefined
          ? {}
          : { likeness_principal_id: input.likenessPrincipalId }),
        uploaded_by: authority.context.actor,
        declared_content_type: input.contentType,
        declared_bytes: input.bytes,
        rule_version: rule.version,
        max_bytes: rule.upload.max_image_bytes,
        lifetime_seconds: lifetime,
        state: 'open',
        opened_at: now,
        expires_at: new Date(now.getTime() + lifetime * 1000),
        version: 1,
        is_synthetic: authority.context.isSynthetic,
      };
      try {
        await mongo.transaction(async (session) => {
          await sessions.insertOne(row, { session });
          await writeMediaAudit(db, session, {
            ...authority,
            entityType: 'media_upload_session',
            entityId: row._id,
            action: 'opened',
            change: {
              kind: 'create',
              after: { state: 'open', usage: row.usage, rule_version: String(row.rule_version) },
            },
          });
        });
      } catch (error) {
        if (
          typeof error !== 'object' ||
          error === null ||
          !('code' in error) ||
          error.code !== 11000
        )
          throw error;
        const concurrent = await sessions.findOne({ _id: input.uploadId });
        if (concurrent === null) throw error;
        requireOwner(concurrent, authority);
        requireSameUpload(concurrent, input);
        return ticket(concurrent);
      }
      return ticket(row);
    },
    async confirmUpload(caller, uploadId) {
      if (!isUuidV7(uploadId)) throw new MediaError('MEDIA.BAD_UPLOAD_ID');
      const authority = await authorise(access(), { caller, permission: 'media.upload' });
      const row = await sessions.findOne({ ...imageScope, _id: uploadId });
      if (row === null) throw new MediaError('MEDIA.UNKNOWN_UPLOAD');
      requireOwner(row, authority);
      return uploadState(await reconcile(row, authority, new Date()));
    },
    async expire() {
      const now = new Date();
      const overdue = sessions
        .find({ ...imageScope, state: 'open', expires_at: { $lte: now } })
        .sort({ expires_at: 1 });
      let failed = 0;
      for await (const row of overdue) {
        const authority = systemAuthority('system:media.upload_expiry', 'media.upload.expire', {
          correlationId: toDisplayId('req', newId('req')),
          isSynthetic: row.is_synthetic,
        });
        try {
          await reconcile(row, authority, now);
        } catch {
          failed += 1; // the others still end; this one is tried again at the next run
        }
      }
      if (failed > 0) throw new MediaError('MEDIA.EXPIRY_INCOMPLETE');
    },
  };
}

function requireOwner(row: UploadSession, authority: Authority): void {
  if (
    row.media_kind !== 'image' ||
    row.fence_id !== undefined ||
    row.uploaded_by !== authority.context.actor ||
    row.is_synthetic !== authority.context.isSynthetic
  ) {
    throw new MediaError('MEDIA.UNKNOWN_UPLOAD');
  }
}

function requireSameUpload(row: UploadSession, input: MediaUploadRequest): void {
  if (
    row.usage !== input.usage ||
    row.subject_id !== input.subjectId ||
    row.depicts_person !== input.depictsPerson ||
    row.likeness_principal_id !== input.likenessPrincipalId ||
    row.declared_content_type !== input.contentType ||
    row.declared_bytes !== input.bytes
  ) {
    throw new MediaError('MEDIA.UPLOAD_CONFLICT');
  }
}

function verifiedArrival(row: UploadSession, file: QuarantineFile | null): Date | null {
  if (
    file?.bytes !== row.declared_bytes ||
    file.bytes > row.max_bytes ||
    file.contentType !== row.declared_content_type ||
    file.receivedAt > row.expires_at
  )
    return null;
  // S3 metadata may truncate to whole seconds. The signed key only exists after opening.
  return file.receivedAt < row.opened_at ? row.opened_at : file.receivedAt;
}

export function uploadState(
  row: Pick<UploadSession, '_id' | 'asset_id' | 'state' | 'rule_version' | 'expires_at'>,
): MediaUploadState {
  return {
    uploadId: row._id,
    assetRef: toDisplayId('asset', row.asset_id as Id<'asset'>),
    state: row.state,
    ruleVersion: row.rule_version,
    expiresAt: row.expires_at.toISOString(),
  };
}
