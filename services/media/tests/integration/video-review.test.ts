import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { ConsentRecorded, ConsentWithdrawn, rfc3339, type Envelope } from '@kalakar/events';
import { toDisplayId, type Id } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import { NotPermitted } from '@kalakar/permissions';
import { mediaPage } from '../../src/application/page.js';
import { videoIntake } from '../../src/application/video-intake.js';
import { videoReview } from '../../src/application/video-review.js';
import { review } from '../../src/application/review.js';
import { withdrawal } from '../../src/application/withdrawal.js';
import { clipFiles, type VideoAsset } from '../../src/domain/video.js';
import { standInCdn } from '../../src/infrastructure/cdn.js';
import { mediaStage } from '../support/stage.js';
import { video, fixture, videoSender } from '../support/videos.js';

const stage = mediaStage();
const uploader = stage.founder;
const reviewer = stage.person('media.review', 'media.withdraw');
const { actor } = reviewer;
const assets = () => stage.root.db.collection<VideoAsset>('asset');
const ref = (id: string) => toDisplayId('asset', id as Id<'asset'>);
const desk = (library = stage.stored, cdn = standInCdn()) => {
  const deps = { mongo: stage.mongo, library, cdn, access: () => stage.access };
  const videos = videoReview(deps);
  return { ...review({ ...deps, videos }), ...withdrawal({ ...deps, videos }) };
};
function consent(principal: string, seq: number, taken = false): Envelope {
  return {
    ...(taken ? ConsentWithdrawn : ConsentRecorded).create({
      aggregateId: toDisplayId('principal', principal as Id<'principal'>),
      payload: {
        principal_id: principal,
        subject_type: 'artisan',
        subject_ref: mint('artisan').id,
        purpose_code: 'likeness',
        notice_version: 2,
        channel: 'field_paper',
        consent_seq: seq,
      },
      context: { actor: uploader.actor, correlationId: uploader.correlationId, isSynthetic: true },
    }),
    recorded_at: rfc3339(new Date()),
  };
}
let clip: Buffer;
beforeAll(async () => {
  clip = await fixture('1280x720');
  await stage.start();
  await stage.publish({ video });
}, 240000);
afterAll(() => stage.stop());

async function ready(principal?: string, wip = false) {
  if (principal) await desk().likeness.handle(consent(principal, 1));
  const id = await videoSender(stage)(clip, wip ? 'work_in_progress' : 'piece_video', principal);
  const tasks = videoIntake({ mongo: stage.mongo, library: stage.stored, storage: stage.held });
  await tasks.processOne();
  await tasks.processOne();
  const assetRef = ref(id);
  const yes = { assetRef, decision: 'approve' as const, audioReviewed: true as const };
  const no = {
    assetRef,
    decision: 'reject' as const,
    reasonCodes: ['MEDIA.UNCONSENTED_VOICE' as const],
  };
  return { id, assetRef, yes, no };
}

async function privateOnly(id: string) {
  for (const file of clipFiles) {
    expect(await stage.stored.get('pub/' + id + '/' + file)).toBeNull();
    expect(await stage.stored.head('variant/' + id + '/' + file)).not.toBeNull();
  }
}

it('shows an expiring private recording only to the owner and reviewers and records a second-person refusal', async () => {
  const { id, assetRef, no, yes } = await ready();
  const api = desk();
  const stranger = stage.person('media.upload');
  expect(await api.reviewCounts(uploader)).toEqual({ waiting: 1, own: 1 });
  expect(await api.reviewCounts(reviewer)).toEqual({ waiting: 1, own: 0 });
  expect(await api.myUploads(stranger)).toEqual([]);
  expect(await api.myUploads(uploader)).toMatchObject([{ assetRef }]);
  await expect(api.viewAsset(stranger, assetRef)).rejects.toThrow('MEDIA.UNKNOWN_ASSET');
  await expect(api.reviewQueue(stranger)).rejects.toThrow(NotPermitted);
  expect(await stage.reviews().reviewQueue(reviewer)).toEqual([]);
  expect(await api.reviewQueue(stage.realPerson('media.review'))).toEqual([]);
  const [row] = await api.reviewQueue(reviewer);
  expect(row).toMatchObject({
    assetRef,
    usage: 'piece_video',
    state: 'awaiting_review',
    video: { hasAudio: false, durationMs: 1000, audioReviewed: false },
  });
  if (!row?.preview) throw new Error('Missing video preview');
  const link = new URL(row.preview.url);
  expect(link.pathname).toContain('/variant/' + id + '/720p.mp4');
  expect(link.searchParams.get('X-Amz-Expires')).toBe('600');
  const bytes = await fetch(link, { headers: { Range: 'bytes=0-31' } });
  expect(bytes.status).toBe(206);
  expect((await bytes.arrayBuffer()).byteLength).toBe(32);
  for (const choice of [yes, no])
    await expect(api.decideAsset(uploader, choice)).rejects.toThrow('MEDIA.REVIEWER_IS_UPLOADER');
  await expect(api.decideAsset(reviewer, { assetRef, decision: 'approve' })).rejects.toThrow(
    'MEDIA.AUDIO_REVIEW_REQUIRED',
  );
  await expect(api.decideAsset(stranger, yes)).rejects.toThrow(NotPermitted);
  expect(await api.decideAsset(reviewer, no)).toMatchObject({
    state: 'rejected',
    preview: null,
    rejection: { stage: 'review', reasonCodes: no.reasonCodes, decidedBy: actor },
  });
  expect((await assets().findOne({ _id: id }))?.audio_reviewed).toBeUndefined();
  expect(await stage.eventsOf(id)).toMatchObject([
    { type: 'AssetRejected', payload: { media_kind: 'video', reason_codes: no.reasonCodes } },
  ]);
  await privateOnly(id);
}, 60000);

it('removes partial public copies and permits one retry and a staff takedown', async () => {
  const { id, assetRef, yes } = await ready(undefined, true);
  const corrupted = desk({
    ...stage.stored,
    get: async (key) => {
      const body = await stage.stored.get(key);
      if (body && key.endsWith('480p.mp4')) body[0] = (body[0] ?? 0) ^ 1;
      return body;
    },
  });
  await expect(corrupted.decideAsset(reviewer, yes)).rejects.toThrow('MEDIA.NOTHING_TO_PUBLISH');
  const lost = desk({
    ...stage.stored,
    publish: async (from, to) => {
      if (!from.endsWith('poster.jpeg')) await stage.stored.publish(from, to);
    },
  });
  await expect(lost.decideAsset(reviewer, yes)).rejects.toThrow('MEDIA.NOTHING_TO_PUBLISH');
  await privateOnly(id);
  const interrupted = desk({
    ...stage.stored,
    publish: async (from, to) => {
      if (from.endsWith('480p.mp4')) throw new Error('synthetic storage failure');
      await stage.stored.publish(from, to);
    },
  });
  await expect(interrupted.decideAsset(reviewer, yes)).rejects.toThrow('synthetic storage failure');
  await privateOnly(id);
  expect(await stage.eventsOf(id)).toHaveLength(0);
  const api = desk();
  const decisions = await Promise.allSettled([
    api.decideAsset(reviewer, yes),
    api.decideAsset(reviewer, yes),
  ]);
  expect(decisions.map((d) => d.status)).toEqual(['fulfilled', 'rejected']);
  const published = await api.viewAsset(reviewer, assetRef);
  const view = { includeSynthetic: true };
  const real = { includeSynthetic: false };
  const client = mediaPage(stage.mongo.db, stage.stored, true).videos;
  if (!client) throw new Error('Synthetic video should be enabled');
  expect(mediaPage(stage.mongo.db, stage.stored).videos).toBeUndefined();
  expect(await client.find(assetRef, real)).toBeNull();
  expect(await client.list(published.subjectId, 'work_in_progress', real)).toEqual([]);
  expect(await client.list(published.subjectId, 'work_in_progress', view)).toMatchObject([
    { asset: assetRef, usage: 'work_in_progress', width: 1280, height: 720, hasAudio: false },
  ]);
  const full = await stage.stored.get('pub/' + id + '/720p.mp4');
  if (!full) throw new Error('Missing public movie');
  expect(await client.read(assetRef, '720p', 1, 11, view)).toEqual(full.subarray(1, 12));
  expect(await client.read(assetRef, '720p', -1, 2, view)).toBeNull();
  expect(await client.read(assetRef, '720p', 3, 2, view)).toBeNull();
  expect(await client.read(assetRef, '720p', 0, full.length, view)).toBeNull();
  expect(await client.read(assetRef, '720p', 0, 10, real)).toBeNull();
  expect(await client.read(assetRef, '../master' as '720p', 0, 10, view)).toBeNull();
  expect(published).toMatchObject({
    state: 'approved',
    video: { audioReviewed: true },
    review: { decidedBy: actor },
  });
  for (const file of clipFiles) {
    expect(await stage.stored.get('pub/' + id + '/' + file)).toEqual(
      await stage.stored.get('variant/' + id + '/' + file),
    );
  }
  expect(await stage.stored.get('pub/' + id + '/master')).toBeNull();
  expect(await stage.eventsOf(id)).toMatchObject([
    {
      type: 'AssetApproved',
      payload: {
        media_kind: 'video',
        usage: 'work_in_progress',
        profiles: ['720p', '480p', 'poster'],
      },
    },
  ]);
  expect(await stage.stored.range('variant/' + id + '/720p.mp4', 1, 11)).toBeNull();
  let reads = 0;
  const concurrent = mediaPage(
    stage.mongo.db,
    {
      ...stage.stored,
      range: async (key, start, end) => {
        reads++;
        const result = await stage.stored.range(key, start, end);
        await api.withdrawAsset(reviewer, { assetRef, reasonCode: 'MEDIA.REPLACED' });
        return result;
      },
    },
    true,
  ).videos;
  if (!concurrent) throw new Error('Missing video service');
  expect(await concurrent.read(assetRef, '720p', 0, 20, view)).toBeNull();
  expect(reads).toBe(1);
  expect(await client.read(assetRef, '720p', 0, 20, view)).toBeNull();
  expect(await client.find(assetRef, view)).toBeNull();
  expect(await client.list(published.subjectId, 'work_in_progress', view)).toEqual([]);
  await privateOnly(id);
  expect((await stage.eventsOf(id)).at(-1)).toMatchObject({
    type: 'AssetWithdrawn',
    payload: { media_kind: 'video', reason_code: 'MEDIA.REPLACED' },
  });
  expect((await stage.auditsOf(id)).map((x) => x[1])).toEqual([
    'video_sanitised',
    'video_queued',
    'video_approved',
    'video_withdrawn',
  ]);
}, 60000);

it('requires current permission before preview and approval including after a fresh grant', async () => {
  const principal = mint('principal').id;
  const { id, assetRef, yes, no } = await ready(principal);
  const api = desk();
  const visible = await api.viewAsset(reviewer, assetRef);
  expect(visible.preview).not.toBeNull();
  expect(JSON.stringify(visible)).not.toContain(principal);
  await api.likeness.handle(consent(principal, 2, true));
  expect((await api.viewAsset(reviewer, assetRef)).preview).toBeNull();
  await expect(api.decideAsset(reviewer, yes)).rejects.toThrow('MEDIA.LIKENESS_NOT_CONSENTED');
  await api.likeness.handle(consent(principal, 3));
  await expect(api.decideAsset(reviewer, yes)).rejects.toThrow('MEDIA.LIKENESS_NOT_CONSENTED');
  await api.decideAsset(reviewer, no);
  await privateOnly(id);
}, 60000);

it('pins the consent sequence and retries a failed CDN removal before acknowledging once', async () => {
  const principal = mint('principal').id;
  const { id, yes } = await ready(principal);
  const api = desk();
  await api.decideAsset(reviewer, yes);
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'approved',
    audio_reviewed: true,
    likeness_consent: { vault_consent_seq: 1, notice_version: 2 },
  });
  const clips = mediaPage(stage.mongo.db, stage.stored, true).videos;
  if (!clips) throw new Error('Missing video service');
  const view = { includeSynthetic: true };
  expect(await clips.find(yes.assetRef, view)).not.toBeNull();
  const grants = stage.root.db.collection<{ _id: string; notice_version: number }>(
    'likeness_consent',
  );
  await grants.updateOne({ _id: principal }, { $set: { notice_version: 3 } });
  expect(await clips.find(yes.assetRef, view)).toBeNull();
  await grants.updateOne({ _id: principal }, { $set: { notice_version: 2 } });
  const mirror = stage.root.db.collection<{ _id: string; vault_consent_seq: number }>(
    'likeness_consent',
  );
  await mirror.updateOne({ _id: principal }, { $set: { vault_consent_seq: 2 } });
  expect(await clips.find(yes.assetRef, view)).toBeNull();
  await mirror.updateOne({ _id: principal }, { $set: { vault_consent_seq: 1 } });
  expect(await clips.find(yes.assetRef, view)).not.toBeNull();
  const revoke = consent(principal, 2, true);
  const bad = desk(stage.stored, {
    kind: 'stand-in',
    invalidate: () => Promise.reject(new Error('synthetic CDN failure')),
  });
  await expect(bad.likeness.handle(revoke)).rejects.toThrow('synthetic CDN failure');
  expect(await stage.eventsOf(id)).toHaveLength(1);
  expect(await api.likeness.handle(revoke)).toBe('handled');
  expect(await api.likeness.handle(revoke)).toBe('duplicate');
  await privateOnly(id);
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'withdrawn',
    withdrawal: { reason_code: 'MEDIA.CONSENT_WITHDRAWN' },
  });
  const events = await stage.eventsOf(id);
  expect(events).toHaveLength(2);
  expect(JSON.stringify(events)).not.toContain(principal);
  expect(events.at(-1)).toMatchObject({
    type: 'AssetWithdrawn',
    payload: { media_kind: 'video', reason_code: 'MEDIA.CONSENT_WITHDRAWN' },
  });
}, 60000);

it('orders vault revocation behind a publication already copying and removes all of its outputs', async () => {
  const principal = mint('principal').id;
  const { id, yes } = await ready(principal);
  const entered = Promise.withResolvers<boolean>();
  const resume = Promise.withResolvers<boolean>();
  const api = desk({
    ...stage.stored,
    publish: async (from, to) => {
      await stage.stored.publish(from, to);
      if (from.endsWith('720p.mp4')) {
        entered.resolve(true);
        await resume.promise;
      }
    },
  });
  const approval = api.decideAsset(reviewer, yes);
  await entered.promise;
  const event = consent(principal, 2, true);
  const withdrawal = api.likeness.handle(event);
  resume.resolve(true);
  await expect(approval).resolves.toMatchObject({ state: 'approved' });
  await expect(withdrawal).resolves.toBe('handled');
  expect(await assets().findOne({ _id: id })).toMatchObject({ state: 'withdrawn' });
  await privateOnly(id);
}, 60000);

it('removes the recording on a superseding grant without reporting a withdrawal by the person', async () => {
  const principal = mint('principal').id;
  const { id, yes } = await ready(principal);
  const api = desk();
  await api.decideAsset(reviewer, yes);
  await api.likeness.handle(consent(principal, 3));
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'withdrawn',
    withdrawal: { reason_code: 'MEDIA.TAKEDOWN' },
  });
  await privateOnly(id);
}, 60000);
