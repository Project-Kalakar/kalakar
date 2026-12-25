import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { mint } from '@kalakar/testing';
import { newUuidV7 } from '@kalakar/ids';
import sharp from 'sharp';
import { videoIntake } from '../../src/application/video-intake.js';
import { videoUploads } from '../../src/application/video-uploads.js';
import { leftovers } from '../../src/domain/clean.js';
import type { VideoAsset } from '../../src/domain/video.js';
import { inspectMovie } from '../../src/domain/video-probe.js';
import { mediaStage } from '../support/stage.js';

// All thresholds and byte buffers are synthetic. The clip is silent and a single
// colour. The test marker must never reach the output or the database.
const stage = mediaStage();
const video = {
  minShortEdgePx: 720,
  maxDurationMs: 1000,
  maxBytes: 8388608,
  detectorVersion: 'video.measurements.v1',
};
const service = () =>
  videoIntake({ mongo: stage.mongo, library: stage.stored, storage: stage.held });
const assets = () => stage.root.db.collection<VideoAsset>('asset');
const marker = 'synthetic-private-marker';
const exec = promisify(execFile);
async function fixture(size: string) {
  const { stdout } = await exec(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=blue:size=' + size + ':rate=10:duration=1',
      '-metadata',
      'title=' + marker,
      '-metadata',
      'location=+00.0000+000.0000/',
      '-metadata:s:v',
      'handler_name=' + marker,
      '-an',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      'frag_keyframe+empty_moov',
      '-f',
      'mp4',
      'pipe:1',
    ],
    { encoding: 'buffer', timeout: 30000, windowsHide: true },
  );
  expect(stdout.includes(marker)).toBe(true);
  return stdout;
}
async function upload(
  bytes: Buffer,
  usage: 'work_in_progress' | 'piece_video' = 'piece_video',
  principal?: string,
) {
  const { videoUpload: send } = videoUploads({
    mongo: stage.mongo,
    storage: stage.held,
    enabled: true,
    access: () => stage.access,
  });
  const uploadId = mint('asset').id;
  await send(stage.founder, {
    action: 'open',
    uploadId,
    subjectId: mint('piece').id,
    depictsPerson: !!principal,
    ...(principal && { likenessPrincipalId: principal }),
    contentType: 'video/mp4',
    bytes: bytes.length,
    usage,
  });
  const { part } = await send(stage.founder, { action: 'part', uploadId, partNumber: 1 });
  if (!part) throw new Error('No part');
  expect((await fetch(part.url, { method: 'PUT', body: new Uint8Array(bytes) })).ok).toBe(true);
  await send(stage.founder, { action: 'complete', uploadId });
  const row = await assets().findOne({ upload_session_id: uploadId });
  if (!row) throw new Error('No receipt');
  return row._id;
}
async function load(key: string) {
  const bytes = await stage.stored.get(key);
  if (!bytes) throw new Error('Missing output');
  expect(bytes.includes(marker)).toBe(false);
  return bytes;
}
beforeAll(async () => {
  await stage.start();
  await stage.publish({ video });
}, 240000);
afterAll(async () => {
  await stage.stop();
});

it('refuses policy settings outside the isolated decoder or measured profile', async () => {
  for (const [change, code] of [
    [{ detectorVersion: 'synthetic.unknown' }, 'MEDIA.UNKNOWN_DETECTOR'],
    [{ minShortEdgePx: 719 }, 'MEDIA.VIDEO_UPSCALE'],
    [{ maxBytes: 67108865 }, 'MEDIA.SIZE_EXCEEDED'],
    [{ maxDurationMs: 120001 }, 'MEDIA.SIZE_EXCEEDED'],
  ] as const)
    await expect(stage.publish({ video: { ...video, ...change } })).rejects.toMatchObject({ code });
});

it('sanitises a silent recording, checks both renditions and marks the poster but keeps everything private', async () => {
  const id = await upload(await fixture('1280x720'), 'work_in_progress');
  const tasks = service();
  await Promise.all([tasks.processOne(), tasks.processOne()]);
  const clean = await assets().findOne({ _id: id });
  expect(clean).toMatchObject({
    state: 'sanitised',
    master: { content_type: 'video/mp4', width_px: 1280, height_px: 720 },
    sanitisation: { arrived_with_location: true },
    video: { container_had_location: true, master: { audio_codec: 'none', duration_ms: 1000 } },
  });
  expect(JSON.stringify(clean)).not.toContain(marker);
  expect(await stage.quarantined(id)).toBe(0);
  inspectMovie(await load('master/' + id));
  // A new host resumes the durable sanitised state under the pinned version.
  await stage.publish({ video: { ...video, maxDurationMs: 999 } });
  await service().processOne();
  const reviewed = await assets().findOne({ _id: id });
  expect(reviewed).toMatchObject({
    state: 'awaiting_review',
    version: 3,
    outputs: {
      hd: { height_px: 720, is_watermarked: true },
      sd: { height_px: 480, is_watermarked: true },
      poster: { height_px: 720, is_watermarked: true },
    },
  });
  expect(reviewed?.gate_results?.map((x) => x.outcome)).toEqual(['passed', 'passed', 'passed']);
  const prefix = 'variant/' + id + '/';
  for (const key of ['720p.mp4', '480p.mp4', 'poster.jpeg']) {
    const bytes = await load(prefix + key);
    expect(await stage.stored.get('pub/' + id + '/' + key)).toBeNull();
    if (key === 'poster.jpeg') {
      expect(leftovers(bytes, 'image/jpeg')).toEqual([]);
      const sample = await sharp(bytes)
        .extract({ left: 960, top: 645, width: 320, height: 75 })
        .greyscale()
        .raw()
        .toBuffer();
      expect(sample.some((value) => value > 200)).toBe(true);
    } else inspectMovie(bytes);
  }
  expect(await stage.eventsOf(id)).toHaveLength(0);
  expect((await stage.auditsOf(id)).map((x) => x[1])).toEqual(['video_sanitised', 'video_queued']);
  await stage.publish({ video });
  const receipt = await stage.root.db
    .collection<{ asset_id: string; expires_at: Date }>('upload_session')
    .findOne({ asset_id: id });
  if (!receipt) throw new Error('Missing receipt');
  const deadline = receipt.expires_at.getTime() + 300000;
  await tasks.sweep(new Date(deadline - 1));
  expect(await stage.quarantined(id)).toBe(0);
  await tasks.sweep(new Date(deadline));
  expect(await stage.held.inspect(id)).toBeNull();
}, 90000);

it('rejects malformed media and records a versioned rejection without a raw upload', async () => {
  const id = await upload(Buffer.from('synthetic invalid video'));
  await service().processOne();
  const row = await assets().findOne({ _id: id });
  expect(row).toMatchObject({
    state: 'rejected',
    rejection: { stage: 'intake', reason_codes: ['MEDIA.UNSUPPORTED_FORMAT'] },
  });
  expect(row?.master).toBeUndefined();
  expect(await stage.quarantined(id)).toBe(0);
  expect(await stage.eventsOf(id)).toMatchObject([
    { type: 'AssetRejected', payload: { media_kind: 'video', usage: 'piece_video' } },
  ]);
});

it('refuses an unreadable MP4 with a valid brand without echoing the probe error', async () => {
  const id = await upload(Buffer.from('000000106674797069736f6d00000000', 'hex'));
  await service().processOne();
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'rejected',
    rejection: { stage: 'intake', reason_codes: ['MEDIA.CORRUPT_FILE'] },
  });
  expect(await stage.quarantined(id)).toBe(0);
});

it('resumes after raw disposal and rejects low resolution before any upscale', async () => {
  const id = await upload(await fixture('640x360'));
  const storage = {
    ...stage.held,
    purge: async (...args: Parameters<typeof stage.held.purge>) => {
      await stage.held.purge(...args);
      throw new Error('simulated crash');
    },
  };
  await expect(
    videoIntake({ mongo: stage.mongo, library: stage.stored, storage }).processOne(),
  ).rejects.toThrow('simulated crash');
  expect((await assets().findOne({ _id: id }))?.state).toBe('received');
  await service().processOne();
  await service().processOne();
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'rejected',
    rejection: { stage: 'gate', reason_codes: ['MEDIA.RESOLUTION_BELOW_FLOOR'] },
  });
  expect(await stage.stored.get('variant/' + id + '/720p.mp4')).toBeNull();
  expect(await stage.eventsOf(id)).toHaveLength(1);
}, 60000);

it('keeps portrait orientation and resumes a partial output write', async () => {
  const id = await upload(await fixture('720x1280'));
  await service().processOne();
  const library = {
    ...stage.stored,
    put: async (...args: Parameters<typeof stage.stored.put>) => {
      if (args[0].endsWith('480p.mp4')) throw new Error('synthetic outage');
      await stage.stored.put(...args);
    },
  };
  await expect(
    videoIntake({ mongo: stage.mongo, library, storage: stage.held }).processOne(),
  ).rejects.toThrow('synthetic outage');
  expect((await assets().findOne({ _id: id }))?.state).toBe('sanitised');
  await service().processOne();
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'awaiting_review',
    outputs: { hd: { width_px: 720, is_watermarked: false }, sd: { width_px: 480 } },
  });
}, 90000);

it('rejects an overlong movie at the pinned gate and checks the master on a retry', async () => {
  await stage.publish({ video: { ...video, maxDurationMs: 999 } });
  const id = await upload(await fixture('1280x720'));
  const tasks = service();
  await tasks.processOne();
  await tasks.processOne();
  expect(await assets().findOne({ _id: id })).toMatchObject({
    state: 'rejected',
    rejection: { stage: 'gate', reason_codes: ['MEDIA.DURATION_EXCEEDED'] },
  });
  await stage.publish({ video });
  const next = await upload(await fixture('1280x720'));
  await tasks.processOne();
  const library = {
    ...stage.stored,
    get: async (key: string) => {
      const bytes = await load(key);
      bytes[bytes.length - 1] = (bytes[bytes.length - 1] ?? 0) ^ 1;
      return bytes;
    },
  };
  await expect(
    videoIntake({ mongo: stage.mongo, library, storage: stage.held }).processOne(),
  ).rejects.toThrow('MEDIA.MASTER_MISMATCH');
  expect((await assets().findOne({ _id: next }))?.state).toBe('sanitised');
  await tasks.processOne();
  expect((await assets().findOne({ _id: next }))?.state).toBe('awaiting_review');
}, 90000);

it('never takes a fenced asset into processing', async () => {
  const id = await upload(Buffer.from('fenced recording'));
  // Explicitly plant a cross-document defect in this isolated database.
  await assets().updateOne(
    { _id: id },
    { $set: { depicts_person: true, likeness_principal_id: newUuidV7(), fence_id: newUuidV7() } },
  );
  await service().processOne();
  expect((await assets().findOne({ _id: id }))?.state).toBe('received');
  expect(await stage.quarantined(id)).toBeGreaterThan(0);
});

it('blocks stale consent before decoding and continues past that receipt', async () => {
  const principal = mint('user').id;
  const mirror = stage.root.db.collection<{
    _id: string;
    decision: string;
    vault_consent_seq: number;
    notice_version: number;
    source_event_id: string;
    updated_at: Date;
  }>('likeness_consent');
  await mirror.insertOne({
    _id: principal,
    decision: 'granted',
    vault_consent_seq: 1,
    notice_version: 1,
    source_event_id: mint('evt').id,
    updated_at: new Date(),
  });
  const id = await upload(Buffer.from('private'), 'piece_video', principal);
  await mirror.updateOne({ _id: principal }, { $set: { decision: 'withdrawn' } });
  const tasks = service();
  await expect(tasks.processOne()).rejects.toThrow('MEDIA.LIKENESS_NOT_CONSENTED');
  const other = await upload(Buffer.from('other'));
  await tasks.processOne();
  expect((await assets().findOne({ _id: other }))?.state).toBe('rejected');
  await mirror.updateOne(
    { _id: principal },
    { $set: { decision: 'granted', updated_at: new Date() } },
  );
  await expect(tasks.processOne()).rejects.toThrow('MEDIA.LIKENESS_NOT_CONSENTED');
  await tasks.sweep(new Date(Date.now() + 8 * 86400000));
  expect(await stage.quarantined(id)).toBe(7);
  expect((await assets().findOne({ _id: id }))?.state).toBe('received');
});
