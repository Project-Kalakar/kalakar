import {
  CreateBucketCommand,
  ListObjectVersionsCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { MediaUploadRequest } from '@kalakar/contracts';
import { mint } from '@kalakar/testing';
import sharp from 'sharp';
import { leftovers } from '../../src/domain/clean.js';
import { encodeMaster, images, type MasterEncoder } from '../../src/infrastructure/images.js';
import { library, type Library } from '../../src/infrastructure/library.js';
import type { QuarantineIntake } from '../../src/infrastructure/quarantine.js';
import { gradient, heic, jpeg, located, png, withJpegSegment } from '../support/pictures.js';
import { MEDIA, QUARANTINE, mediaStage } from '../support/stage.js';

// Every person, figure and picture is invented (plan §B14). Identity is a stand-in that lets the
// two founders do everything; media.test.ts holds the refusals. MinIO and MongoDB, never AWS or Atlas.
const stage = mediaStage();
const {
  founder,
  publish,
  latest,
  desk,
  pipeline,
  sweepLater,
  upload,
  assetOf,
  quarantined,
  auditsOf,
} = stage;

beforeAll(() => stage.start(), 240_000);
afterAll(() => stage.stop());

describe('a piece photograph', () => {
  it('arrives with coordinates, leaves without them, passes its gate and waits for review', async () => {
    const { assetId } = await upload(await jpeg(located(gradient(1620, 1080))), {
      contentType: 'image/jpeg',
    });
    await pipeline().process();
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({
      state: 'awaiting_review',
      master: {
        key: 'master/' + assetId,
        content_type: 'image/jpeg',
        width_px: 1620,
        height_px: 1080,
      },
      sanitisation: { arrived_with_location: true },
      gate_results: [
        { gate: 'resolution', outcome: 'passed', measured: 1080, threshold: 1080 },
        { gate: 'blur', outcome: 'not_configured' },
        { gate: 'background', outcome: 'not_configured' },
        { gate: 'colour_cast', outcome: 'not_configured' },
        { gate: 'aspect', outcome: 'not_configured' },
      ],
      version: 3,
    });
    expect(asset.quarantine_purged_at?.getTime()).toBeGreaterThanOrEqual(
      asset.received_at.getTime(),
    );
    expect(asset.sanitisation?.stripper_version).toMatch(/^pixels\.v1 sharp-/);
    // The master in the bucket is the one the record describes, and carries nothing.
    const master = await stage.stored.get('master/' + assetId);
    if (master === null) throw new Error('Expected the master');
    expect(createHash('sha256').update(master).digest('hex')).toBe(asset.master?.sha256);
    expect(master.length).toBe(asset.master?.bytes);
    expect(leftovers(master, 'image/jpeg')).toEqual([]);
    expect((await sharp(master).metadata()).exif).toBeUndefined();
    // Five profiles in three formats, each where its key says, each the size it says.
    expect(asset.variants).toHaveLength(15);
    for (const variant of asset.variants ?? []) {
      expect(variant.key).toBe(`variant/${assetId}/${variant.profile}.${variant.format}`);
      const file = await stage.stored.get(variant.key);
      if (file === null) throw new Error('Expected ' + variant.key);
      expect(file.length).toBe(variant.bytes);
      expect(leftovers(file, `image/${variant.format}` as 'image/jpeg')).toEqual([]);
      expect(await sharp(file).metadata()).toMatchObject({
        width: variant.width_px,
        height: variant.height_px,
      });
    }
    expect(
      asset.variants?.find(({ profile, format }) => profile === 'zoom' && format === 'avif'),
    ).toMatchObject({ width_px: 1620, height_px: 1080, is_watermarked: false });
    expect(await auditsOf(assetId)).toEqual([
      ['system:media.pipeline', 'sanitised', 'media.intake.process'],
      ['system:media.pipeline', 'queued_for_review', 'media.intake.process'],
    ]);
  }, 60_000);

  it('purges the raw upload so that its link cannot write again, and clears the key once the link is dead', async () => {
    const { assetId, url, headers } = await upload(await png(gradient(1080, 1080)), {
      contentType: 'image/png',
    });
    await pipeline().process();
    expect((await assetOf(assetId)).state).toBe('awaiting_review');
    expect(await quarantined(assetId)).toBe(0); // emptied, still there
    const again = await fetch(url, {
      method: 'PUT',
      headers,
      body: await png(gradient(1080, 1080)),
    });
    expect(again.status).toBe(412);
    expect(await quarantined(assetId)).toBe(0);
    await pipeline().sweep(); // the link still lives
    expect(await quarantined(assetId)).toBe(0);
    await sweepLater(33); // dead by our clock, maybe not by storage's
    expect(await quarantined(assetId)).toBe(0);
    await sweepLater(36);
    expect(await quarantined(assetId)).toBeNull();
  }, 60_000);

  it('is rejected at its gate, keeping its master and its numbers, with no variants', async () => {
    const { assetId } = await upload(await jpeg(gradient(1600, 1079)), {
      contentType: 'image/jpeg',
    });
    await pipeline().process();
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({
      state: 'rejected',
      rejection: {
        stage: 'gate',
        reason_codes: ['MEDIA.RESOLUTION_BELOW_FLOOR'],
        decided_by: 'system:media.pipeline',
      },
      master: { width_px: 1600, height_px: 1079 },
    });
    expect(asset.gate_results).toHaveLength(5);
    expect(asset.gate_results?.[0]).toEqual({
      gate: 'resolution',
      outcome: 'failed',
      measured: 1079,
      threshold: 1080,
      detector_version: 'resolution.short_edge.v1',
      reason_code: 'MEDIA.RESOLUTION_BELOW_FLOOR',
    });
    expect(asset.variants).toBeUndefined();
    expect(await stage.stored.head(`variant/${assetId}/tiny.jpeg`)).toBeNull();
    expect((await auditsOf(assetId)).map(([, action]) => action)).toEqual([
      'sanitised',
      'rejected',
    ]);
  }, 60_000);

  it('is rejected at intake when the file is not what it was said to be, and nothing is kept', async () => {
    const pretending = await upload(await png(gradient(64, 64)), { contentType: 'image/jpeg' });
    const broken = await upload((await jpeg(gradient(256, 256))).subarray(0, 400), {
      contentType: 'image/jpeg',
    });
    await pipeline().process();
    for (const [{ assetId }, code] of [
      [pretending, 'MEDIA.CONTENT_TYPE_MISMATCH'],
      [broken, 'MEDIA.CORRUPT_FILE'],
    ] as const) {
      const asset = await assetOf(assetId);
      expect(asset).toMatchObject({
        state: 'rejected',
        rejection: { stage: 'intake', reason_codes: [code], decided_by: 'system:media.pipeline' },
      });
      expect(asset.master).toBeUndefined();
      expect(asset.quarantine_purged_at).toBeInstanceOf(Date);
      expect(await stage.stored.head('master/' + assetId)).toBeNull();
      expect(await quarantined(assetId)).toBe(0);
    }
  }, 60_000);

  it('is refused, and no master written, when its master keeps any metadata', async () => {
    const leaky: MasterEncoder = async (pixels, type) => {
      const { bytes } = await encodeMaster(pixels, type);
      return { bytes: withJpegSegment(bytes, 0xe1, Buffer.from('Exif\0\0left behind')) };
    };
    const { assetId } = await upload(await jpeg(gradient(1200, 1200)), {
      contentType: 'image/jpeg',
    });
    await pipeline({ images: images(leaky) }).process();
    expect(await assetOf(assetId)).toMatchObject({
      state: 'rejected',
      rejection: { stage: 'intake', reason_codes: ['MEDIA.METADATA_NOT_REMOVABLE'] },
    });
    expect(await stage.stored.head('master/' + assetId)).toBeNull();
  }, 60_000);
});

describe('internal evidence', () => {
  it('is never gated: a small photograph of a chipped pot is sanitised and filed with its variants', async () => {
    const { assetId } = await upload(heic('gps'), {
      usage: 'condition_note',
      contentType: 'image/heic',
    });
    await pipeline().process();
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({
      state: 'filed',
      sanitisation: { arrived_with_location: true },
      master: { width_px: 96, height_px: 64 },
    });
    expect(asset.gate_results).toBeUndefined();
    // Smaller than every profile, so never enlarged: fifteen variants at the master's size.
    expect(asset.variants).toHaveLength(15);
    expect(
      new Set(asset.variants?.map(({ width_px, height_px }) => [width_px, height_px].join('x'))),
    ).toEqual(new Set(['96x64']));
    expect((await auditsOf(assetId)).map(([, action]) => action)).toEqual(['sanitised', 'filed']);
  }, 60_000);
});

describe('a run that stops half-way', () => {
  it('after the purge, is finished from what the purge recorded', async () => {
    const crashing: QuarantineIntake = {
      ...stage.held,
      purge: async (id, verdict) => {
        await stage.held.purge(id, verdict);
        throw new Error('the host stopped here');
      },
    };
    const clean = await upload(await jpeg(located(gradient(1500, 1100))), {
      contentType: 'image/jpeg',
    });
    const broken = await upload(Buffer.from('not a picture at all'), { contentType: 'image/png' });
    await expect(pipeline({ quarantine: crashing }).process()).rejects.toThrow(
      'MEDIA.INTAKE_INCOMPLETE',
    );
    for (const { assetId } of [clean, broken]) {
      expect((await assetOf(assetId)).state).toBe('received');
      expect(await quarantined(assetId)).toBe(0); // the raw file is already gone
    }
    await pipeline().process();
    expect(await assetOf(clean.assetId)).toMatchObject({
      state: 'awaiting_review',
      sanitisation: { arrived_with_location: true },
    });
    expect(await assetOf(broken.assetId)).toMatchObject({
      state: 'rejected',
      rejection: { stage: 'intake', reason_codes: ['MEDIA.UNSUPPORTED_FORMAT'] },
    });
  }, 60_000);

  it('after sanitising, judges and files from the master in the bucket', async () => {
    let refused = 0;
    const failing: Library = {
      ...stage.stored,
      put: async (key, ...rest) => {
        if (key.startsWith('variant/') && refused++ === 0) throw new Error('storage is down');
        await stage.stored.put(key, ...rest);
      },
    };
    const { assetId } = await upload(await jpeg(gradient(1300, 1100)), {
      contentType: 'image/jpeg',
    });
    await expect(pipeline({ library: failing }).process()).rejects.toThrow(
      'MEDIA.INTAKE_INCOMPLETE',
    );
    expect((await assetOf(assetId)).state).toBe('sanitised');
    await pipeline().process();
    expect(await assetOf(assetId)).toMatchObject({ state: 'awaiting_review', version: 3 });
  }, 60_000);
});

describe('the order of the work', () => {
  it('stores the master before purging the raw upload, so that a failed write loses nothing', async () => {
    let refused = 0;
    const failing: Library = {
      ...stage.stored,
      put: async (key, ...rest) => {
        if (key.startsWith('master/') && refused++ === 0) throw new Error('storage is down');
        await stage.stored.put(key, ...rest);
      },
    };
    const { assetId } = await upload(await jpeg(gradient(1400, 1100)), {
      contentType: 'image/jpeg',
    });
    await expect(pipeline({ library: failing }).process()).rejects.toThrow(
      'MEDIA.INTAKE_INCOMPLETE',
    );
    expect((await assetOf(assetId)).state).toBe('received');
    expect(await quarantined(assetId)).toBeGreaterThan(0); // the raw upload is still there
    await pipeline().process();
    expect((await assetOf(assetId)).state).toBe('awaiting_review');
  }, 60_000);

  it('lets one run win when two work on the same picture, and the other changes nothing', async () => {
    const { assetId } = await upload(await jpeg(gradient(1450, 1100)), {
      contentType: 'image/jpeg',
    });
    let raced = false;
    const racing: Library = {
      ...stage.stored,
      put: async (key, ...rest) => {
        if (key === 'master/' + assetId && !raced) {
          raced = true;
          await pipeline().process(); // another run takes the same picture all the way
        }
        await stage.stored.put(key, ...rest);
      },
    };
    await pipeline({ library: racing }).process();
    expect(await assetOf(assetId)).toMatchObject({ state: 'awaiting_review', version: 3 });
    expect((await auditsOf(assetId)).map(([, action]) => action)).toEqual([
      'sanitised',
      'queued_for_review',
    ]);
  }, 60_000);
});

describe('a master read back from the bucket', () => {
  it('must be the one the record describes, or nothing is made from it', async () => {
    let refused = 0;
    const failing: Library = {
      ...stage.stored,
      put: async (key, ...rest) => {
        if (key.startsWith('variant/') && refused++ === 0) throw new Error('storage is down');
        await stage.stored.put(key, ...rest);
      },
    };
    const { assetId } = await upload(await jpeg(gradient(1250, 1100)), {
      contentType: 'image/jpeg',
    });
    await expect(pipeline({ library: failing }).process()).rejects.toThrow(
      'MEDIA.INTAKE_INCOMPLETE',
    );
    const asset = await assetOf(assetId);
    expect(asset.state).toBe('sanitised');
    // Another picture of exactly the same length now stands at the master's key.
    const master = await stage.stored.get('master/' + assetId);
    if (master === null) throw new Error('Expected the master');
    const other = Buffer.from(master);
    other[other.length - 3] = (other[other.length - 3] ?? 0) ^ 0xff;
    await stage.stored.put('master/' + assetId, other, 'image/jpeg');
    await expect(pipeline().process()).rejects.toThrow('MEDIA.INTAKE_INCOMPLETE');
    expect(await assetOf(assetId)).toMatchObject({ state: 'sanitised', version: asset.version });
    expect(await stage.stored.head(`variant/${assetId}/tiny.jpeg`)).toBeNull();
    await stage.stored.put('master/' + assetId, master, 'image/jpeg');
    await pipeline().process();
    expect((await assetOf(assetId)).state).toBe('awaiting_review');
  }, 60_000);
});

describe('the pinned rule', () => {
  it('judges and sizes an upload by the version its session opened under, not a later one', async () => {
    const pinned = await latest();
    const { assetId } = await upload(await jpeg(gradient(1200, 1150)), {
      contentType: 'image/jpeg',
    });
    await publish({
      gates: { resolution: { threshold: 1200, detectorVersion: 'resolution.short_edge.v1' } },
      variantProfiles: [
        { profile: 'tiny', longEdgePx: 50 },
        { profile: 'card', longEdgePx: 500 },
      ],
    });
    await pipeline().process();
    await publish();
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({ state: 'awaiting_review', rule_version: pinned });
    expect(
      asset.variants?.filter(({ format }) => format === 'jpeg').map(({ profile }) => profile),
    ).toEqual(['card', 'detail', 'thumb', 'tiny', 'zoom']);
  }, 60_000);
});

describe('the quarantine sweep', () => {
  it('removes a file that came after its session ended, and only once its link is dead', async () => {
    // Two seconds, with nothing slow inside them: open, wait, expire.
    await publish({ sessionLifetimeSeconds: 2 });
    const request: MediaUploadRequest = {
      uploadId: mint('asset').id,
      usage: 'piece_primary',
      subjectId: mint('piece').id,
      depictsPerson: false,
      contentType: 'image/png',
      bytes: 10,
    };
    await desk().openUpload(founder, request);
    const { asset_id: assetId } = (await stage.root.db
      .collection<{ _id: string; asset_id: string }>('upload_session')
      .findOne({ _id: request.uploadId })) ?? { asset_id: '' };
    await new Promise((done) => setTimeout(done, 2200));
    await stage.desk().expire();
    // In flight when the link died: storage has it, after the session's end.
    await stage.s3.send(
      new PutObjectCommand({
        Bucket: QUARANTINE,
        Key: 'quarantine/' + assetId,
        Body: Buffer.alloc(10),
        ContentType: 'image/png',
      }),
    );
    await publish();
    await sweepLater(4);
    expect(await quarantined(assetId)).toBe(10);
    await sweepLater(6);
    expect(await quarantined(assetId)).toBeNull();
  }, 60_000);

  it('keeps an upload whose link has died while it waits: for the expiry job, or for the pipeline', async () => {
    // Sent in time and never confirmed: only confirmation or the expiry job can say it arrived.
    const request: MediaUploadRequest = {
      uploadId: mint('asset').id,
      usage: 'piece_primary',
      subjectId: mint('piece').id,
      depictsPerson: false,
      contentType: 'image/jpeg',
      bytes: 0,
    };
    const file = await jpeg(gradient(1100, 1100));
    const ticket = await desk().openUpload(founder, { ...request, bytes: file.length });
    if (ticket.upload === null) throw new Error('Expected a signed link');
    await fetch(ticket.upload.url, { method: 'PUT', headers: ticket.upload.headers, body: file });
    const unconfirmed =
      (
        await stage.root.db
          .collection<{ _id: string; asset_id: string }>('upload_session')
          .findOne({ _id: request.uploadId })
      )?.asset_id ?? '';
    // Confirmed, and not yet taken by the pipeline.
    const { assetId: waiting } = await upload(await jpeg(gradient(1100, 1100)), {
      contentType: 'image/jpeg',
    });
    await sweepLater(60);
    expect(await quarantined(unconfirmed)).toBe(file.length);
    expect(await quarantined(waiting)).toBeGreaterThan(0);
    await desk().confirmUpload(founder, request.uploadId);
    await pipeline().process();
    expect((await assetOf(unconfirmed)).state).toBe('awaiting_review');
    expect((await assetOf(waiting)).state).toBe('awaiting_review');
  }, 60_000);

  it('never touches a key it knows nothing of, nor an upload still waiting for the pipeline', async () => {
    const stranger = mint('asset').id;
    await stage.s3.send(
      new PutObjectCommand({
        Bucket: QUARANTINE,
        Key: 'quarantine/' + stranger,
        Body: Buffer.alloc(3),
      }),
    );
    const { assetId } = await upload(await jpeg(gradient(1100, 1100)), {
      contentType: 'image/jpeg',
    });
    await sweepLater(60);
    expect(await quarantined(stranger)).toBe(3);
    expect(await quarantined(assetId)).toBeGreaterThan(0);
    await pipeline().process();
  }, 60_000);
});

describe('the media bucket', () => {
  it('restricts a private range to a single current HD recording', async () => {
    const id = mint('asset').id;
    const key = 'variant/' + id + '/720p.mp4';
    const bytes = Buffer.from('synthetic');
    await stage.stored.put(key, bytes, 'video/mp4');
    const version = (await stage.stored.head(key))?.version;
    if (!version) throw new Error('Missing synthetic version');
    const { reviewRange } = stage.stored;
    expect(await reviewRange(id, version, bytes.length, 0, 1)).toEqual(bytes.subarray(0, 2));
    for (const other of [key, 'master/' + id, 'pub/' + id, '../' + id, mint('asset').id]) {
      expect(await reviewRange(other, version, bytes.length, 0, 1)).toBeNull();
    }
    for (const stale of ['', 'null', version + '-other']) {
      expect(await reviewRange(id, stale, bytes.length, 0, 1)).toBeNull();
    }
    expect(await reviewRange(id, version, bytes.length + 1, 0, 1)).toBeNull();
    for (const [start, end] of [
      [-1, 1],
      [0, bytes.length],
      [0, 0.5],
      [2, 1],
    ] as const) {
      expect(await reviewRange(id, version, bytes.length, start, end)).toBeNull();
    }
    await stage.stored.put(key, bytes, 'image/jpeg');
    const wrong = (await stage.stored.head(key))?.version;
    if (!wrong) throw new Error('Missing replacement version');
    expect(await reviewRange(id, wrong, bytes.length, 0, 1)).toBeNull();
  });

  it('keeps every version of a key, and the service has no way to delete one', async () => {
    const key = 'master/' + mint('asset').id;
    await stage.stored.put(key, Buffer.from('one'), 'image/jpeg');
    await stage.stored.put(key, Buffer.from('two'), 'image/jpeg');
    const versions = await stage.s3.send(
      new ListObjectVersionsCommand({ Bucket: MEDIA, Prefix: key }),
    );
    expect(versions.Versions).toHaveLength(2);
    expect(Object.keys(stage.stored)).not.toContain('delete');
    expect(Object.keys(stage.stored).sort()).toEqual([
      'check',
      'close',
      'get',
      'head',
      'publish',
      'put',
      'range',
      'reviewRange',
      'signGet',
      'unpublish',
    ]);
    // A public copy is made only from a variant, only under pub/, and only it can be taken away.
    for (const [from, to] of [
      [key, 'pub/x/tiny.jpeg'],
      ['variant/x/tiny.jpeg', 'variant/y/tiny.jpeg'],
    ] as const) {
      await expect(stage.stored.publish(from, to)).rejects.toMatchObject({
        code: 'MEDIA.NOT_A_PUBLIC_PATH',
      });
    }
    for (const other of [key, 'variant/x/tiny.jpeg', 'quarantine/x']) {
      expect(await stage.stored.range(other, 0, 1)).toBeNull();
      await expect(stage.stored.unpublish(other)).rejects.toMatchObject({
        code: 'MEDIA.NOT_A_PUBLIC_PATH',
      });
    }
    const after = await stage.s3.send(
      new ListObjectVersionsCommand({ Bucket: MEDIA, Prefix: key }),
    );
    expect(after.Versions).toHaveLength(2);
    expect(after.DeleteMarkers ?? []).toHaveLength(0);
  });

  it('is refused unless it keeps versions', async () => {
    const Bucket = 'kalakar-test-unversioned';
    await stage.s3.send(new CreateBucketCommand({ Bucket }));
    const plain = library(Bucket, stage.settings);
    try {
      await expect(plain.check()).rejects.toMatchObject({ code: 'MEDIA.LIBRARY_NOT_VERSIONED' });
      await stage.s3.send(
        new PutBucketVersioningCommand({
          Bucket,
          VersioningConfiguration: { Status: 'Suspended' },
        }),
      );
      await expect(plain.check()).rejects.toMatchObject({ code: 'MEDIA.LIBRARY_NOT_VERSIONED' });
      await expect(stage.stored.check()).resolves.toBeUndefined();
    } finally {
      plain.close();
    }
  });
});
