import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { ConsentRecorded, ConsentWithdrawn, rfc3339, type Envelope } from '@kalakar/events';
import { toDisplayId, type Id } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import { NotPermitted } from '@kalakar/permissions';
import { adminOperations } from '@kalakar/contracts/admin';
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
const desk = (library = stage.stored, cdn = standInCdn(), now = Date.now) => {
  const deps = { mongo: stage.mongo, library, cdn, access: () => stage.access };
  const videos = videoReview(deps, now);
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

function ticketOf(preview: { url: string } | null | undefined) {
  if (!preview) throw new Error('Missing recording');
  expect(preview.url).toMatch(/^\/api\/admin\/media\/review\/video\?ticket=[0-9a-f-]{36}$/);
  return preview.url.split('=')[1] ?? '';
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
  const wire = adminOperations.viewMediaAsset.output;
  expect(wire.safeParse(row).success).toBe(true);
  expect(
    wire.safeParse({
      ...row,
      preview: { ...row.preview, url: 'https://storage.example.test/clip.mp4' },
    }).success,
  ).toBe(false);
  expect(
    wire.safeParse({ ...row, preview: { ...row.preview, url: row.preview.url + '&other=1' } })
      .success,
  ).toBe(false);
  expect(wire.safeParse({ ...row, video: undefined }).success).toBe(false);
  const ticket = ticketOf(row.preview);
  const read = (who = reviewer, range = 'bytes=0-31') => api.readReviewVideo(who, ticket, range);
  const slice = await read();
  expect(slice?.window).toEqual({ start: 0, end: 31, partial: true });
  const privateHD = await stage.stored.get('variant/' + id + '/720p.mp4');
  if (!privateHD || !slice?.window) throw new Error('Private bytes missing');
  expect(slice.bytes).toEqual(privateHD.subarray(0, 32));
  expect(await read({ ...reviewer, sessionId: uploader.sessionId })).toBeNull();
  expect(await read({ ...reviewer, actor: uploader.actor })).toBeNull();
  expect(await read({ ...reviewer, onBehalfOf: uploader.actor })).toBeNull();
  expect(await read(uploader)).toBeNull();
  expect(await read({ ...reviewer, correlationId: mint('req').displayId })).not.toBeNull();
  expect(await desk().readReviewVideo(reviewer, ticket, undefined)).toBeNull();
  expect(await stage.reviews().readReviewVideo(reviewer, ticket, undefined)).toBeNull();
  expect(await read(reviewer, 'bytes=1-1,3-3')).toEqual({ size: privateHD.length, window: null });
  const mine = ticketOf((await api.myUploads(uploader))[0]?.preview);
  const tail = await api.readReviewVideo(uploader, mine, 'bytes=-3');
  expect(tail?.window && tail.bytes).toEqual(privateHD.subarray(-3));
  expect(await stage.stored.range('variant/' + id + '/720p.mp4', 0, 31)).toBeNull();

  // A valid ticket must never substitute for permission on the next request.
  let revoked = false;
  const scoped = review({
    mongo: stage.mongo,
    library: stage.stored,
    access: () =>
      revoked
        ? {
            evaluate: () =>
              Promise.resolve({ kind: 'deny' as const, reason: 'ACCESS.NOT_HELD' as const }),
          }
        : stage.access,
    videos: videoReview({ mongo: stage.mongo, library: stage.stored, cdn: standInCdn() }),
  });
  const old = ticketOf((await scoped.viewAsset(reviewer, assetRef)).preview);
  revoked = true;
  await expect(scoped.readReviewVideo(reviewer, old, undefined)).rejects.toThrow(NotPermitted);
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
  expect(await read()).toBeNull();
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
  const ticket = ticketOf(visible.preview);
  expect(JSON.stringify(visible)).not.toContain(principal);
  await api.likeness.handle(consent(principal, 2, true));
  expect(await api.readReviewVideo(reviewer, ticket, 'bytes=0-1')).toBeNull();
  expect((await api.viewAsset(reviewer, assetRef)).preview).toBeNull();
  await expect(api.decideAsset(reviewer, yes)).rejects.toThrow('MEDIA.LIKENESS_NOT_CONSENTED');
  await api.likeness.handle(consent(principal, 3));
  expect(await api.readReviewVideo(reviewer, ticket, undefined)).toBeNull();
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

it('withholds a private preview if consent is withdrawn during storage lookup', async () => {
  const principal = mint('principal').id;
  const { assetRef, no } = await ready(principal);
  const grants = stage.root.db.collection<{
    _id: string;
    vault_consent_seq: number;
    notice_version: number;
  }>('likeness_consent');
  for (const drift of [{ vault_consent_seq: 2 }, { notice_version: 3 }]) {
    const changedGrant = desk({
      ...stage.stored,
      head: async (key) => {
        const info = await stage.stored.head(key);
        await grants.updateOne({ _id: principal }, { $set: drift });
        return info;
      },
    });
    expect((await changedGrant.viewAsset(reviewer, assetRef)).preview).toBeNull();
    await grants.updateOne(
      { _id: principal },
      { $set: { vault_consent_seq: 1, notice_version: 2 } },
    );
  }
  let changed = false;
  const api = desk({
    ...stage.stored,
    head: async (key) => {
      const info = await stage.stored.head(key);
      if (!changed) {
        await desk().likeness.handle(consent(principal, 2, true));
        changed = true;
      }
      return info;
    },
  });
  const result = await api.viewAsset(reviewer, assetRef);
  expect(changed).toBe(true);
  expect(result.preview === null).toBe(true);
  expect((await api.decideAsset(reviewer, no)).state).toBe('rejected');
}, 60000);

it('rechecks the ticket, receipt, live grant and deadline around a private read', async () => {
  const principal = mint('principal').id;
  const { assetRef, id, no } = await ready(principal, true);
  const grants = stage.root.db.collection<{
    _id: string;
    vault_consent_seq: number;
    notice_version: number;
  }>('likeness_consent');
  let now = Date.now();
  let reads = 0;
  let after = () => Promise.resolve();
  const api = desk(
    {
      ...stage.stored,
      signGet: () => Promise.reject(new Error('Refuse direct video links')),
      reviewRange: async (...args) => {
        reads++;
        const bytes = await stage.stored.reviewRange(...args);
        await after();
        return bytes;
      },
    },
    standInCdn(),
    () => now,
  );
  const view = await api.viewAsset(reviewer, assetRef);
  const ticket = ticketOf(view.preview);
  expect(view.preview?.expiresAt).toBe(new Date(now + 600000).toISOString());
  const read = () => api.readReviewVideo(reviewer, ticket, 'bytes=4-7');
  const normal = await read();
  expect(normal?.window && Buffer.from(normal.bytes).toString('ascii')).toBe('ftyp');
  await grants.updateOne({ _id: principal }, { $set: { vault_consent_seq: 2 } });
  expect(await read()).toBeNull();
  await grants.updateOne({ _id: principal }, { $set: { vault_consent_seq: 1, notice_version: 3 } });
  expect(await read()).toBeNull();
  await grants.updateOne({ _id: principal }, { $set: { notice_version: 2 } });
  await assets().updateOne({ _id: id }, { $inc: { version: 1 } });
  expect(await read()).toBeNull();
  await assets().updateOne({ _id: id }, { $inc: { version: -1 } });
  expect(reads).toBe(1);
  after = () => {
    now += 600000;
    return Promise.resolve();
  };
  expect(await read()).toBeNull();
  expect(reads).toBe(2);
  expect(await read()).toBeNull();
  expect(reads).toBe(2);
  const another = ticketOf((await api.viewAsset(reviewer, assetRef)).preview);
  after = async () => {
    await api.likeness.handle(consent(principal, 2, true));
  };
  expect(await api.readReviewVideo(reviewer, another, undefined)).toBeNull();
  expect(reads).toBe(3);
  await api.decideAsset(reviewer, no);
}, 60000);

it('withholds bytes after a change to private storage or a concurrent refusal without a person', async () => {
  const { assetRef, id, no } = await ready();
  const key = 'variant/' + id + '/720p.mp4';
  const hd = await stage.stored.get(key);
  const stored = await stage.stored.head(key);
  if (!hd || !stored?.version) throw new Error('No private HD version');
  let refuse = false;
  let short = false;
  const api = desk({
    ...stage.stored,
    reviewRange: async (...args) => {
      const bytes = await stage.stored.reviewRange(...args);
      if (refuse) await desk().decideAsset(reviewer, no);
      return short ? Buffer.alloc(1) : bytes;
    },
  });
  const withoutVersion = desk({
    ...stage.stored,
    head: () => Promise.resolve({ ...stored, version: 'null' }),
  });
  expect((await withoutVersion.viewAsset(reviewer, assetRef)).preview).toBeNull();
  const ticket = ticketOf((await api.viewAsset(reviewer, assetRef)).preview);
  const full = await api.readReviewVideo(reviewer, ticket, undefined);
  expect(full?.window).toEqual({ start: 0, end: hd.length - 1, partial: false });
  expect(full?.window && full.bytes).toEqual(hd);
  short = true;
  expect(await api.readReviewVideo(reviewer, ticket, 'bytes=4-7')).toBeNull();
  short = false;
  await stage.stored.put(key, hd, 'video/mp4', stored.metadata);
  expect((await stage.stored.head(key))?.version).not.toBe(stored.version);
  expect(await api.readReviewVideo(reviewer, ticket, 'bytes=0-3')).toBeNull();
  const fresh = ticketOf((await api.viewAsset(reviewer, assetRef)).preview);
  refuse = true;
  expect(await api.readReviewVideo(reviewer, fresh, 'bytes=0-3')).toBeNull();
  expect((await assets().findOne({ _id: id }))?.state).toBe('rejected');
}, 60000);
