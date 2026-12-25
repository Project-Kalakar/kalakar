import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { ListMultipartUploadsCommand } from '@aws-sdk/client-s3';
import { NotPermitted } from '@kalakar/permissions';
import { mint } from '@kalakar/testing';
import { videoUploads } from '../../src/application/video-uploads.js';
import { mediaStage, QUARANTINE } from '../support/stage.js';

// All identities, rules, measurements and bytes are synthetic. Multipart transport
// must quarantine arbitrary bytes. Only the separate processing job trusts a decoder.
function needed<T>(value: T | null): T {
  if (value === null) throw new Error('Missing video test fixture');
  return value;
}
const stage = mediaStage();
const user = stage.person('media.upload');
const size = 8 * 1024 * 1024;
const limits = {
  minShortEdgePx: 720,
  maxBytes: size + 3,
  maxDurationMs: 4000,
  detectorVersion: 'video.measurements.v1',
};
const draft = () =>
  ({
    action: 'open',
    uploadId: mint('asset').id,
    usage: 'piece_video',
    subjectId: mint('piece').id,
    depictsPerson: false,
    contentType: 'video/mp4',
    bytes: size + 3,
  }) as const;
const service = (enabled = true, clock = () => new Date()) =>
  videoUploads({
    mongo: stage.mongo,
    storage: stage.held,
    access: () => stage.access,
    enabled,
    clock,
  });
const sessions = () =>
  stage.root.db.collection<{
    _id: string;
    asset_id: string;
    video: { max_duration_ms: number };
    fence_id?: string;
  }>('upload_session');
const transfers = async () =>
  (await stage.s3.send(new ListMultipartUploadsCommand({ Bucket: QUARANTINE }))).Uploads ?? [];
beforeAll(async () => {
  await stage.start();
  await expect(service().videoUpload(user, draft())).rejects.toMatchObject({
    code: 'MEDIA.VIDEO_DISABLED',
  });
  await stage.publish({ video: limits });
}, 240000);
afterAll(async () => {
  await stage.stop();
});

it('requires a two-person video rule, test storage, a synthetic uploader and a matching owner', async () => {
  const input = draft();
  const { videoUpload: send } = service();
  const grant = { ...limits, maxBytes: limits.maxBytes + 1 };
  const terms = {
    ...needed(await stage.rules().currentIntakeRule(user)).terms,
    version: 3,
    video: grant,
  };
  const { requestId } = await stage
    .rules()
    .requestIntakeRule(stage.founder, { terms, justification: 'Synthetic video policy' });
  const changed = await stage.rules().requestIntakeRule(stage.founder, {
    terms: { ...terms, video: limits },
    justification: 'Changed synthetic policy',
  });
  const digest = (id: string) => stage.approvalSubject(id)?.split(' | ').at(-1);
  expect(digest(requestId)).toMatch(/^[a-f0-9]{64}$/);
  expect(digest(changed.requestId)).not.toBe(digest(requestId));
  await expect(
    stage.rules().publishIntakeRule(stage.founder, {
      terms: { ...terms, video: limits },
      approvalId: requestId,
    }),
  ).rejects.toMatchObject({ code: 'MEDIA.BAD_APPROVAL' });
  expect((await stage.rules().currentIntakeRule(user))?.terms.video).toEqual(limits);
  await expect(service(false).videoUpload(user, input)).rejects.toMatchObject({
    code: 'MEDIA.VIDEO_DISABLED',
  });
  await expect(send(stage.realPerson('media.upload'), input)).rejects.toMatchObject({
    code: 'MEDIA.VIDEO_DISABLED',
  });
  await expect(send(stage.person('media.review'), input)).rejects.toThrow(NotPermitted);
  await expect(send(user, { ...input, bytes: limits.maxBytes + 1 })).rejects.toMatchObject({
    code: 'MEDIA.SIZE_EXCEEDED',
  });
  await expect(send(user, { ...input, usage: 'artisan_at_work' })).rejects.toMatchObject({
    code: 'MEDIA.BAD_LIKENESS',
  });
  await expect(
    send(user, { ...input, likenessPrincipalId: mint('user').id }),
  ).rejects.toMatchObject({ code: 'MEDIA.BAD_LIKENESS' });
  const opened = await send(user, input);
  expect(opened.state).toBe('open');
  expect(await send(user, input)).toEqual(opened);
  await expect(send(user, { ...input, bytes: 1 })).rejects.toMatchObject({
    code: 'MEDIA.UPLOAD_CONFLICT',
  });
  await expect(
    send(stage.other, { action: 'abort', uploadId: input.uploadId }),
  ).rejects.toMatchObject({ code: 'MEDIA.UNKNOWN_UPLOAD' });
  await expect(stage.desk().confirmUpload(user, input.uploadId)).rejects.toMatchObject({
    code: 'MEDIA.UNKNOWN_UPLOAD',
  });
  await sessions().updateOne({ _id: input.uploadId }, { $set: { 'video.max_duration_ms': 1 } });
  await expect(
    send(user, { action: 'part', uploadId: input.uploadId, partNumber: 1 }),
  ).rejects.toMatchObject({ code: 'MEDIA.VIDEO_DISABLED' });
  expect(await transfers()).toHaveLength(0);
});

it('signs only the exact parts and records one receipt after storage completed before a restart', async () => {
  const input = draft();
  const { videoUpload: send } = service();
  const { uploadId } = input;
  await send(user, input);
  await stage.publish({ video: { ...limits, maxDurationMs: limits.maxDurationMs + 1 } });
  const first = { action: 'part', uploadId, partNumber: 1 } as const;
  const finish = { action: 'complete', uploadId } as const;
  await expect(send(user, { ...first, partNumber: 3 })).rejects.toMatchObject({
    code: 'MEDIA.VIDEO_PART',
  });
  await expect(send(user, { ...first, partNumber: 2 })).rejects.toMatchObject({
    code: 'MEDIA.VIDEO_INCOMPLETE',
  });
  const a = needed((await send(user, first)).part);
  expect(a).toMatchObject({ offset: 0, bytes: size, partNumber: 1 });
  expect(new URL(a.url).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  expect((await fetch(a.url, { method: 'PUT', body: Buffer.alloc(1) })).ok).toBe(false);
  expect((await fetch(a.url, { method: 'PUT', body: Buffer.alloc(size) })).ok).toBe(true);
  await expect(send(user, finish)).rejects.toMatchObject({ code: 'MEDIA.VIDEO_INCOMPLETE' });
  const b = needed((await service().videoUpload(user, { ...first, partNumber: 2 })).part);
  expect(b).toMatchObject({ offset: size, bytes: 3, partNumber: 2 });
  expect((await fetch(b.url, { method: 'PUT', body: Buffer.alloc(3) })).ok).toBe(true);
  const session = needed(await sessions().findOne({ _id: uploadId }));
  await stage.held.multipart.complete({
    asset_id: session.asset_id,
    declared_bytes: input.bytes,
    declared_content_type: input.contentType,
    opened_at: new Date(),
    lifetime_seconds: 1800,
  });
  const desk = service();
  const [receipt, replay] = await Promise.all([
    desk.videoUpload(user, finish),
    desk.videoUpload(user, finish),
  ]);
  expect(receipt).toMatchObject({ state: 'received', part: null });
  expect(replay).toEqual(receipt);
  expect(await send(user, { action: 'abort', uploadId })).toEqual(receipt);
  expect(await stage.assetOf(session.asset_id)).toMatchObject({
    media_kind: 'video',
    state: 'received',
    subject_id: input.subjectId,
  });
  expect(await stage.quarantined(session.asset_id)).toBe(input.bytes);
  expect((await stage.auditsOf(uploadId)).map((row) => row[1])).toEqual([
    'video_opened',
    'video_received',
  ]);
  expect(await transfers()).toHaveLength(0);
}, 30000);

it('closes a QuickTime transfer and refuses later cancellation or a second receipt', async () => {
  const { videoUpload: send } = service();
  const { uploadId } = await send(user, {
    ...draft(),
    usage: 'work_in_progress',
    contentType: 'video/quicktime',
    bytes: 4,
  });
  const { part } = await send(user, { action: 'part', uploadId, partNumber: 1 });
  expect((await fetch(needed(part).url, { method: 'PUT', body: Buffer.alloc(4) })).ok).toBe(true);
  const done = await send(user, { action: 'complete', uploadId });
  expect(done.state).toBe('received');
  expect(await service().videoUpload(user, { action: 'complete', uploadId })).toEqual(done);
});

it('aborts outstanding links durably, rejects stale consent and honours an erasure fence', async () => {
  const { videoUpload: send } = service();
  const input = {
    ...draft(),
    usage: 'artisan_at_work',
    depictsPerson: true,
    likenessPrincipalId: mint('user').id,
    bytes: 1,
  } as const;
  const { uploadId } = input;
  await expect(send(user, input)).rejects.toMatchObject({ code: 'MEDIA.LIKENESS_NOT_CONSENTED' });
  const mirror = stage.root.db.collection<{
    _id: string;
    decision: string;
    vault_consent_seq: number;
    notice_version: number;
    source_event_id: string;
    updated_at: Date;
  }>('likeness_consent');
  await mirror.insertOne({
    _id: input.likenessPrincipalId,
    decision: 'granted',
    vault_consent_seq: 1,
    notice_version: 1,
    source_event_id: mint('evt').id,
    updated_at: new Date(),
  });
  await send(user, input);
  const part = { action: 'part', uploadId, partNumber: 1 } as const;
  const url = needed((await send(user, part)).part).url;
  await mirror.updateOne({ _id: input.likenessPrincipalId }, { $set: { decision: 'withdrawn' } });
  await expect(send(user, { action: 'complete', uploadId })).rejects.toMatchObject({
    code: 'MEDIA.LIKENESS_NOT_CONSENTED',
  });
  expect((await fetch(url, { method: 'PUT', body: Buffer.alloc(1) })).ok).toBe(false);
  expect(await transfers()).toHaveLength(0);
  await mirror.updateOne(
    { _id: input.likenessPrincipalId },
    { $set: { decision: 'granted', updated_at: new Date() } },
  );
  await expect(send(user, part)).rejects.toMatchObject({ code: 'MEDIA.LIKENESS_NOT_CONSENTED' });
  const fresh = await send(user, { ...input, uploadId: mint('asset').id });
  await sessions().updateOne({ _id: fresh.uploadId }, { $set: { fence_id: mint('evt').id } });
  await expect(send(user, { ...part, uploadId: fresh.uploadId })).rejects.toMatchObject({
    code: 'MEDIA.UNKNOWN_UPLOAD',
  });
  expect(await transfers()).toHaveLength(0);
});

it('discards cancelled and expired uploads without accepting late parts or callbacks', async () => {
  const { videoUpload: send } = service();
  const input = draft();
  const { uploadId } = await send(user, input);
  const first = { action: 'part', uploadId, partNumber: 1 } as const;
  await send(user, first);
  expect((await send(user, { action: 'abort', uploadId })).state).toBe('cancelled');
  expect((await service().videoUpload(user, first)).state).toBe('cancelled');
  const late = await send(user, draft());
  const url = needed((await send(user, { ...first, uploadId: late.uploadId })).part).url;
  const later = service(true, () => new Date(Date.parse(late.expiresAt) + 1000));
  await later.expireVideos();
  expect((await send(user, { action: 'complete', uploadId: late.uploadId })).state).toBe('expired');
  expect((await fetch(url, { method: 'PUT', body: Buffer.alloc(size) })).ok).toBe(false);
  expect(await transfers()).toHaveLength(0);
  expect(
    await stage.quarantined(needed(await sessions().findOne({ _id: uploadId })).asset_id),
  ).toBeNull();
  expect((await stage.auditsOf(late.uploadId)).map((row) => row[1])).toEqual([
    'video_opened',
    'video_expired',
  ]);
});
