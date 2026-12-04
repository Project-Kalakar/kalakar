import {
  CreateBucketCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { MediaIntakeTerms, MediaUploadRequest, StaffContract } from '@kalakar/contracts';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import {
  needsElevation,
  type AccessContract,
  type Caller,
  type Decision,
} from '@kalakar/permissions';
import { mint, startMinio, startMongo, type TestMinio, type TestMongo } from '@kalakar/testing';
import sharp from 'sharp';
import { intake, type AssetDocument } from '../../src/application/intake.js';
import { intakeRules } from '../../src/application/intake-rules.js';
import { uploads } from '../../src/application/uploads.js';
import { leftovers } from '../../src/domain/clean.js';
import { encodeMaster, images, type MasterEncoder } from '../../src/infrastructure/images.js';
import { library, type Library } from '../../src/infrastructure/library.js';
import { quarantine, type QuarantineIntake } from '../../src/infrastructure/quarantine.js';
import { gradient, heic, jpeg, located, png, withJpegSegment } from '../support/pictures.js';

// Every person, figure and picture is invented (plan §B14). Identity is a stand-in that lets the
// two founders do everything; media.test.ts holds the refusals. MinIO and MongoDB, never AWS or Atlas.
const DATABASE = 'kalakar_media';
const QUARANTINE = 'kalakar-test-quarantine';
const MEDIA = 'kalakar-test-media';
let server: TestMongo;
let minio: TestMinio;
let mongo: ServiceMongo;
let root: ServiceMongo;
let s3: S3Client;
let held: ReturnType<typeof quarantine>;
let stored: Library;

const person = (): Caller => ({
  actor: mint('user').displayId,
  onBehalfOf: null,
  sessionId: mint('user').id,
  correlationId: mint('req').displayId,
});
const founder = person();
const other = person();
const approvals = new Map<string, string>();
const access: AccessContract = {
  evaluate(request) {
    const { caller, permission, dualControl } = request;
    const approved =
      typeof dualControl === 'object' &&
      approvals.get(dualControl.requestId) === dualControl.subjectRef;
    return Promise.resolve<Decision>({
      kind: 'permit',
      authority: {
        context: { actor: caller.actor, correlationId: caller.correlationId, isSynthetic: true },
        permissionUsed: permission,
        granted: { via: 'direct_grant' },
        elevation: approved
          ? { kind: 'dual_control', elevationId: dualControl.requestId, approvedBy: other.actor }
          : needsElevation(request)
            ? { kind: 'step_up', elevationId: caller.sessionId }
            : { kind: 'none' },
      },
    });
  },
};
const staff = {
  requestApproval: (_caller: Caller, { subjectRef }: { subjectRef: string }) => {
    const requestId = mint('asset').id;
    approvals.set(requestId, subjectRef);
    return Promise.resolve({ requestId, expiresAt: new Date() });
  },
} as unknown as StaffContract;

/** Decision 0031's settings, unless a test says otherwise. */
const v1 = (version: number, over: Partial<MediaIntakeTerms> = {}): MediaIntakeTerms => ({
  version,
  sessionLifetimeSeconds: 1800,
  maxImageBytes: 20971520,
  maxDocumentBytes: 10485760,
  gates: { resolution: { threshold: 1080, detectorVersion: 'resolution.short_edge.v1' } },
  variantProfiles: [
    { profile: 'tiny', longEdgePx: 96 },
    { profile: 'thumb', longEdgePx: 240 },
    { profile: 'card', longEdgePx: 640 },
    { profile: 'detail', longEdgePx: 1280 },
    { profile: 'zoom', longEdgePx: 2048 },
  ],
  ...over,
});
/** The version in force now: read, never counted, so that one test cannot shift another's. */
const latest = async () =>
  (
    await root.db
      .collection<{ version: number }>('intake_rule_version')
      .find({ rule_set: 'media.intake' })
      .sort({ version: -1 })
      .limit(1)
      .toArray()
  )[0]?.version ?? 0;
const publish = async (over: Partial<MediaIntakeTerms> = {}) => {
  const terms = v1((await latest()) + 1, over);
  const rules = intakeRules(
    mongo,
    () => access,
    () => staff,
  );
  const { requestId } = await rules.requestIntakeRule(founder, {
    terms,
    justification: 'Synthetic Media rule',
  });
  await rules.publishIntakeRule(founder, { terms, approvalId: requestId });
};

const desk = () => uploads({ mongo, storage: held, access: () => access });
const pipeline = (over: Partial<Parameters<typeof intake>[0]> = {}) =>
  intake({ mongo, quarantine: held, library: stored, images: images(), ...over });
/** The sweep, asked as if it were this many minutes from now. Links live 30, plus 5 for clocks. */
const sweepLater = (minutes: number) =>
  pipeline({ clock: () => new Date(Date.now() + minutes * 60_000) }).sweep();

/** Opens a session, sends the file through its signed link as a browser would, and confirms. */
async function upload(
  file: Buffer,
  over: Partial<MediaUploadRequest> & Pick<MediaUploadRequest, 'contentType'>,
): Promise<{ assetId: string; url: string; headers: Record<string, string> }> {
  const request: MediaUploadRequest = {
    uploadId: mint('asset').id,
    usage: 'piece_primary',
    subjectId: mint('piece').id,
    depictsPerson: false,
    bytes: file.length,
    ...over,
  };
  const ticket = await desk().openUpload(founder, request);
  if (ticket.upload === null) throw new Error('Expected a signed link');
  const sent = await fetch(ticket.upload.url, {
    method: 'PUT',
    headers: ticket.upload.headers,
    body: file,
  });
  expect(sent.status).toBe(200);
  expect(await desk().confirmUpload(founder, request.uploadId)).toMatchObject({
    state: 'received',
  });
  const session = await root.db
    .collection<{ _id: string; asset_id: string }>('upload_session')
    .findOne({ _id: request.uploadId });
  if (session === null) throw new Error('Expected the session');
  return { assetId: session.asset_id, url: ticket.upload.url, headers: ticket.upload.headers };
}

const assetOf = async (id: string) => {
  const found = await root.db.collection<AssetDocument>('asset').findOne({ _id: id });
  if (found === null) throw new Error('Expected the asset');
  return found;
};
const quarantined = async (id: string) => {
  try {
    const head = await s3.send(
      new HeadObjectCommand({ Bucket: QUARANTINE, Key: 'quarantine/' + id }),
    );
    return head.ContentLength ?? -1;
  } catch {
    return null;
  }
};
const auditsOf = async (entityId: string) =>
  (
    await root.db
      .collection<{ envelope: { actor: string; payload: Record<string, unknown> } }>('outbox')
      .find({ 'envelope.payload.entity_id': entityId })
      .sort({ created_at: 1, _id: 1 })
      .toArray()
  ).map(({ envelope: { actor, payload } }) => [
    actor,
    payload['action'],
    payload['permission_used'],
  ]);

beforeAll(async () => {
  [server, minio] = await Promise.all([startMongo(['DM-15']), startMinio()]);
  mongo = createMongo({ uri: server.appUri('DM-15', DATABASE), database: DATABASE });
  root = createMongo({ uri: server.rootUri, database: DATABASE });
  const settings = {
    endpoint: minio.endpoint,
    region: 'ap-south-1',
    forcePathStyle: true,
    credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
  };
  s3 = new S3Client(settings);
  await s3.send(new CreateBucketCommand({ Bucket: QUARANTINE }));
  await s3.send(new CreateBucketCommand({ Bucket: MEDIA }));
  await s3.send(
    new PutBucketVersioningCommand({
      Bucket: MEDIA,
      VersioningConfiguration: { Status: 'Enabled' },
    }),
  );
  held = quarantine(QUARANTINE, settings);
  stored = library(MEDIA, settings);
  await publish();
}, 240_000);

afterAll(async () => {
  held.close();
  stored.close();
  s3.destroy();
  await mongo.close();
  await root.close();
  await Promise.all([server.stop(), minio.stop()]);
});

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
    const master = await stored.get('master/' + assetId);
    if (master === null) throw new Error('Expected the master');
    expect(createHash('sha256').update(master).digest('hex')).toBe(asset.master?.sha256);
    expect(master.length).toBe(asset.master?.bytes);
    expect(leftovers(master, 'image/jpeg')).toEqual([]);
    expect((await sharp(master).metadata()).exif).toBeUndefined();
    // Five profiles in three formats, each where its key says, each the size it says.
    expect(asset.variants).toHaveLength(15);
    for (const variant of asset.variants ?? []) {
      expect(variant.key).toBe(`variant/${assetId}/${variant.profile}.${variant.format}`);
      const file = await stored.get(variant.key);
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
    expect(await stored.head(`variant/${assetId}/tiny.jpeg`)).toBeNull();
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
      expect(await stored.head('master/' + assetId)).toBeNull();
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
    expect(await stored.head('master/' + assetId)).toBeNull();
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
      ...held,
      purge: async (id, verdict) => {
        await held.purge(id, verdict);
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
      ...stored,
      put: async (key, ...rest) => {
        if (key.startsWith('variant/') && refused++ === 0) throw new Error('storage is down');
        await stored.put(key, ...rest);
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
      ...stored,
      put: async (key, ...rest) => {
        if (key.startsWith('master/') && refused++ === 0) throw new Error('storage is down');
        await stored.put(key, ...rest);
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
      ...stored,
      put: async (key, ...rest) => {
        if (key === 'master/' + assetId && !raced) {
          raced = true;
          await pipeline().process(); // another run takes the same picture all the way
        }
        await stored.put(key, ...rest);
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
      ...stored,
      put: async (key, ...rest) => {
        if (key.startsWith('variant/') && refused++ === 0) throw new Error('storage is down');
        await stored.put(key, ...rest);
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
    const master = await stored.get('master/' + assetId);
    if (master === null) throw new Error('Expected the master');
    const other = Buffer.from(master);
    other[other.length - 3] = (other[other.length - 3] ?? 0) ^ 0xff;
    await stored.put('master/' + assetId, other, 'image/jpeg');
    await expect(pipeline().process()).rejects.toThrow('MEDIA.INTAKE_INCOMPLETE');
    expect(await assetOf(assetId)).toMatchObject({ state: 'sanitised', version: asset.version });
    expect(await stored.head(`variant/${assetId}/tiny.jpeg`)).toBeNull();
    await stored.put('master/' + assetId, master, 'image/jpeg');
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
    const { asset_id: assetId } = (await root.db
      .collection<{ _id: string; asset_id: string }>('upload_session')
      .findOne({ _id: request.uploadId })) ?? { asset_id: '' };
    await new Promise((done) => setTimeout(done, 2200));
    await uploads({ mongo, storage: held, access: () => access }).expire();
    // In flight when the link died: storage has it, after the session's end.
    await s3.send(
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
        await root.db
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
    await s3.send(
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
  it('keeps every version of a key, and the service has no way to delete one', async () => {
    const key = 'master/' + mint('asset').id;
    await stored.put(key, Buffer.from('one'), 'image/jpeg');
    await stored.put(key, Buffer.from('two'), 'image/jpeg');
    const versions = await s3.send(new ListObjectVersionsCommand({ Bucket: MEDIA, Prefix: key }));
    expect(versions.Versions).toHaveLength(2);
    expect(Object.keys(stored)).not.toContain('delete');
    expect(Object.keys(stored).sort()).toEqual(['check', 'close', 'get', 'head', 'put']);
  });

  it('is refused unless it keeps versions', async () => {
    const Bucket = 'kalakar-test-unversioned';
    await s3.send(new CreateBucketCommand({ Bucket }));
    const plain = library(Bucket, {
      endpoint: minio.endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    });
    try {
      await expect(plain.check()).rejects.toMatchObject({ code: 'MEDIA.LIBRARY_NOT_VERSIONED' });
      await s3.send(
        new PutBucketVersioningCommand({
          Bucket,
          VersioningConfiguration: { Status: 'Suspended' },
        }),
      );
      await expect(plain.check()).rejects.toMatchObject({ code: 'MEDIA.LIBRARY_NOT_VERSIONED' });
      await expect(stored.check()).resolves.toBeUndefined();
    } finally {
      plain.close();
    }
  });
});
