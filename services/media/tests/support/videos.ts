import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mint } from '@kalakar/testing';
import { videoUploads } from '../../src/application/video-uploads.js';
import type { VideoAsset } from '../../src/domain/video.js';
import { expect } from '@jest/globals';
import type { mediaStage } from './stage.js';

// All thresholds and byte buffers are synthetic. The clip is silent and a single
// colour. The test marker must never reach the output or the database.
export const video = {
  minShortEdgePx: 720,
  maxDurationMs: 1000,
  maxBytes: 8388608,
  detectorVersion: 'video.measurements.v1',
};
export const marker = 'synthetic-private-marker';
const exec = promisify(execFile);
export async function fixture(size: string) {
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
export function videoSender(stage: ReturnType<typeof mediaStage>) {
  const assets = () => stage.root.db.collection<VideoAsset>('asset');
  return async function upload(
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
  };
}
