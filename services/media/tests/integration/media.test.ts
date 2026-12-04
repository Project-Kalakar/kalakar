import { PutBucketVersioningCommand, CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { MediaIntakeTerms, MediaUploadRequest, StaffContract } from '@kalakar/contracts';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import {
  NotPermitted,
  needsElevation,
  type AccessContract,
  type Caller,
  type Decision,
} from '@kalakar/permissions';
import { mint, startMinio, startMongo, type TestMinio, type TestMongo } from '@kalakar/testing';
import { intakeRules } from '../../src/application/intake-rules.js';
import { uploads } from '../../src/application/uploads.js';
import {
  quarantine,
  type Quarantine,
  type QuarantineFile,
} from '../../src/infrastructure/quarantine.js';

// Every person, figure and file here is invented (plan §B14). Identity is a stand-in; the host's own
// test runs Media on the real one.
const DATABASE = 'kalakar_media';
let server: TestMongo;
let minio: TestMinio;
let mongo: ServiceMongo;
let root: ServiceMongo;

const person = (): Caller => ({
  actor: mint('user').displayId,
  onBehalfOf: null,
  sessionId: mint('user').id,
  correlationId: mint('req').displayId,
});
const founder = person();
const other = person();
const uploader = person(); // may upload, and nothing else
const visitor = person(); // may do nothing with media
const real = person(); // not a test account
const holds: Readonly<Record<string, readonly string[]>> = {
  [founder.actor]: ['media.upload', 'media.intake.approve'],
  [other.actor]: ['media.upload', 'media.intake.approve'],
  [uploader.actor]: ['media.upload'],
  [real.actor]: ['media.upload'],
  [visitor.actor]: ['account.self.manage'],
};
const approvals = new Map<string, { subjectRef: string; requestedBy: string }>();
const access: AccessContract = {
  evaluate(request) {
    const { caller, permission, dualControl } = request;
    if (holds[caller.actor]?.includes(permission) !== true) {
      return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
    }
    const permit = (elevation: Extract<Decision, { kind: 'permit' }>['authority']['elevation']) =>
      Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: caller.actor,
            correlationId: caller.correlationId,
            isSynthetic: caller.actor !== real.actor,
          },
          permissionUsed: permission,
          granted: { via: 'direct_grant' },
          elevation,
        },
      });
    if (dualControl === undefined || dualControl === 'own_row') {
      return permit(
        needsElevation(request)
          ? { kind: 'step_up', elevationId: caller.sessionId }
          : { kind: 'none' },
      );
    }
    const approval = approvals.get(dualControl.requestId);
    if (approval?.requestedBy !== caller.actor || approval.subjectRef !== dualControl.subjectRef) {
      return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NO_APPROVAL' });
    }
    approvals.delete(dualControl.requestId);
    return permit({
      kind: 'dual_control',
      elevationId: dualControl.requestId,
      approvedBy: caller.actor === founder.actor ? other.actor : founder.actor,
    });
  },
};
const asking: Pick<StaffContract, 'requestApproval'> = {
  requestApproval: ({ actor }, { subjectRef }) => {
    const requestId = mint('asset').id;
    approvals.set(requestId, { subjectRef, requestedBy: actor });
    return Promise.resolve({ requestId, expiresAt: new Date() });
  },
};
const staff = asking as StaffContract;

/** What storage says of each file; a file not named here has not arrived. */
const files = new Map<string, QuarantineFile | Error>();
const storage: Quarantine = {
  sign: ({ assetId }) => Promise.resolve('https://storage.example.test/' + assetId),
  inspect(assetId) {
    const found = files.get(assetId);
    return found instanceof Error ? Promise.reject(found) : Promise.resolve(found ?? null);
  },
  check: () => Promise.resolve(),
  close: () => undefined,
};
const rules = () =>
  intakeRules(
    mongo,
    () => access,
    () => staff,
  );
const desk = () => uploads({ mongo, storage, access: () => access });

const terms = (version: number, sessionLifetimeSeconds = 600): MediaIntakeTerms => ({
  version,
  sessionLifetimeSeconds,
  maxImageBytes: 1000,
  maxDocumentBytes: 1000,
  gates: {},
  variantProfiles: [
    { profile: 'tiny', longEdgePx: 10 },
    { profile: 'card', longEdgePx: 20 },
  ],
});
const publish = async (proposed: MediaIntakeTerms) => {
  const { requestId } = await rules().requestIntakeRule(founder, {
    terms: proposed,
    justification: 'Synthetic Media rule',
  });
  await rules().publishIntakeRule(founder, { terms: proposed, approvalId: requestId });
  return requestId;
};
const draft = (over: Partial<MediaUploadRequest> = {}): MediaUploadRequest => ({
  uploadId: mint('asset').id,
  usage: 'piece_primary',
  subjectId: mint('piece').id,
  depictsPerson: false,
  contentType: 'image/png',
  bytes: 500,
  ...over,
});
const sessionOf = async (uploadId: string) => {
  const found = await root.db
    .collection<{
      _id: string;
      asset_id: string;
      state: string;
      expires_at: Date;
      opened_at: Date;
    }>('upload_session')
    .findOne({ _id: uploadId });
  if (found === null) throw new Error('Expected the session');
  return found;
};
const auditsOf = async (entityId: string) =>
  (
    await root.db
      .collection<{ envelope: { actor: string; payload: Record<string, unknown> } }>('outbox')
      .find({ 'envelope.payload.entity_id': entityId })
      .sort({ created_at: 1, _id: 1 })
      .toArray()
  ).map(({ envelope: { actor, payload } }) => ({
    actor,
    action: payload['action'],
    permission: payload['permission_used'],
    elevation: payload['elevation'],
    approvedBy: payload['approved_by'],
  }));
const arrives = async (uploadId: string, over: Partial<QuarantineFile> = {}) => {
  const { asset_id, opened_at } = await sessionOf(uploadId);
  files.set(asset_id, {
    bytes: 500,
    contentType: 'image/png',
    receivedAt: new Date(opened_at.getTime() + 1000),
    ...over,
  });
};
const past = (milliseconds: number) =>
  new Promise<void>((done) => {
    setTimeout(done, milliseconds);
  });

beforeAll(async () => {
  [server, minio] = await Promise.all([startMongo(['DM-15']), startMinio()]);
  mongo = createMongo({ uri: server.appUri('DM-15', DATABASE), database: DATABASE });
  root = createMongo({ uri: server.rootUri, database: DATABASE });
}, 240_000);

afterAll(async () => {
  await mongo.close();
  await root.close();
  await Promise.all([server.stop(), minio.stop()]);
});

describe('the intake rule', () => {
  it('is published by two people, on the audit trail, and is the next number', async () => {
    await expect(
      rules().requestIntakeRule(uploader, { terms: terms(1), justification: 'Synthetic rule' }),
    ).rejects.toThrow(NotPermitted);
    for (const wrong of [2, 3]) {
      await expect(
        rules().requestIntakeRule(founder, {
          terms: terms(wrong),
          justification: 'Synthetic rule',
        }),
      ).rejects.toMatchObject({ code: 'MEDIA.RULE_VERSION_NOT_NEXT' });
    }
    const id = await publish(terms(1));
    expect(await auditsOf(id)).toEqual([
      {
        actor: founder.actor,
        action: 'published',
        permission: 'media.intake.approve',
        elevation: 'dual_control',
        approvedBy: other.actor,
      },
    ]);
    await expect(
      rules().requestIntakeRule(founder, { terms: terms(1), justification: 'Synthetic rule' }),
    ).rejects.toMatchObject({ code: 'MEDIA.RULE_VERSION_NOT_NEXT' });
  });

  it('names only detectors this build has, so that two people cannot approve a rule that stalls', async () => {
    const proposed = (gates: MediaIntakeTerms['gates']) =>
      rules().requestIntakeRule(founder, {
        terms: { ...terms(2), gates },
        justification: 'Synthetic detector rule',
      });
    for (const gates of [
      { resolution: { threshold: 1080, detectorVersion: 'resolution.long_edge.v1' } },
      { blur: { threshold: 4000, detectorVersion: 'blur.laplacian.v1' } },
    ]) {
      await expect(proposed(gates)).rejects.toMatchObject({ code: 'MEDIA.UNKNOWN_DETECTOR' });
    }
    expect(approvals.size).toBe(0);
  });

  it('made by test accounts never governs a real upload', async () => {
    await expect(desk().openUpload(real, draft())).rejects.toMatchObject({
      code: 'MEDIA.INTAKE_RULE_REQUIRED',
    });
  });
});

describe('an upload', () => {
  it('is opened and confirmed only by someone who may upload', async () => {
    const refused = draft();
    await expect(desk().openUpload(visitor, refused)).rejects.toThrow(NotPermitted);
    expect(await root.db.collection('upload_session').countDocuments()).toBe(0);
    const open = draft();
    await desk().openUpload(uploader, open);
    await expect(desk().confirmUpload(visitor, open.uploadId)).rejects.toThrow(NotPermitted);
    expect(await auditsOf(open.uploadId)).toMatchObject([
      { action: 'opened', actor: uploader.actor, permission: 'media.upload', elevation: 'none' },
    ]);
  });

  it('becomes an asset that agrees with what was opened', async () => {
    const open = draft({
      usage: 'artisan_portrait',
      subjectId: mint('artisan').id,
      depictsPerson: true,
      likenessPrincipalId: mint('artisan').id,
    });
    await desk().openUpload(uploader, open);
    expect(await desk().confirmUpload(uploader, open.uploadId)).toMatchObject({ state: 'open' });
    await arrives(open.uploadId);
    expect(await desk().confirmUpload(uploader, open.uploadId)).toMatchObject({
      state: 'received',
    });
    const { asset_id } = await sessionOf(open.uploadId);
    expect(
      await root.db.collection<{ _id: string }>('asset').findOne({ _id: asset_id }),
    ).toMatchObject({
      upload_session_id: open.uploadId,
      usage: 'artisan_portrait',
      subject_kind: 'artisan',
      subject_id: open.subjectId,
      depicts_person: true,
      likeness_principal_id: open.likenessPrincipalId,
      uploaded_by: uploader.actor,
      state: 'received',
      rule_version: 1,
      is_synthetic: true,
    });
    expect((await auditsOf(open.uploadId)).map(({ action }) => action)).toEqual([
      'opened',
      'received',
    ]);
  });

  it.each([
    ['another size', { bytes: 499 }],
    ['another type', { contentType: 'image/jpeg' }],
  ])('is not received as %s', async (_name, over) => {
    const open = draft();
    await desk().openUpload(uploader, open);
    await arrives(open.uploadId, over);
    expect(await desk().confirmUpload(uploader, open.uploadId)).toMatchObject({ state: 'open' });
  });

  it('of work in progress is refused until a watermark is chosen (decision 0039)', async () => {
    const wip = draft({ usage: 'work_in_progress' });
    await expect(desk().openUpload(uploader, wip)).rejects.toMatchObject({
      code: 'MEDIA.WATERMARK_NOT_CHOSEN',
    });
    const sessions = root.db.collection<{ _id: string }>('upload_session');
    expect(await sessions.countDocuments({ _id: wip.uploadId })).toBe(0);
  });

  it('answers the same request again, and refuses another under its ID', async () => {
    const open = draft();
    const ticket = await desk().openUpload(uploader, open);
    expect(await desk().openUpload(uploader, open)).toEqual(ticket);
    for (const over of [
      { usage: 'work_in_progress' as const },
      { subjectId: mint('piece').id },
      { contentType: 'image/jpeg' as const },
      { bytes: 501 },
      { depictsPerson: true, likenessPrincipalId: mint('artisan').id },
    ]) {
      await expect(desk().openUpload(uploader, { ...open, ...over })).rejects.toMatchObject({
        code: 'MEDIA.UPLOAD_CONFLICT',
      });
    }
    await expect(desk().openUpload(founder, open)).rejects.toMatchObject({
      code: 'MEDIA.UNKNOWN_UPLOAD',
    });
  });
});

describe('the expiry job', () => {
  it('ends what nobody sent, and not what arrived in time or is still open', async () => {
    const waiting = draft();
    await desk().openUpload(uploader, waiting);
    await publish(terms(2, 1));
    const [unsent, inTime, late] = [draft(), draft(), draft()];
    for (const each of [unsent, inTime, late]) await desk().openUpload(uploader, each);
    await arrives(inTime.uploadId, { receivedAt: (await sessionOf(inTime.uploadId)).opened_at });
    // In flight when the URL died: storage has it, but after the expiry.
    const { expires_at } = await sessionOf(late.uploadId);
    await arrives(late.uploadId, { receivedAt: new Date(expires_at.getTime() + 1000) });
    await past(1500);
    await desk().expire();
    const states = async () =>
      Promise.all(
        [unsent, inTime, late, waiting].map(
          async ({ uploadId }) => (await sessionOf(uploadId)).state,
        ),
      );
    expect(await states()).toEqual(['expired', 'received', 'expired', 'open']);
    expect((await auditsOf(unsent.uploadId))[1]).toEqual({
      actor: 'system:media.upload_expiry',
      action: 'expired',
      permission: 'media.upload.expire',
      elevation: 'none',
      approvedBy: null,
    });
    const { asset_id } = await sessionOf(late.uploadId);
    expect(
      await root.db.collection<{ _id: string }>('asset').countDocuments({ _id: asset_id }),
    ).toBe(0);
  });

  it('goes on past one it cannot read, and still reports it', async () => {
    const [unreadable, fine] = [draft(), draft()];
    for (const each of [unreadable, fine]) await desk().openUpload(uploader, each);
    files.set((await sessionOf(unreadable.uploadId)).asset_id, new Error('storage is down'));
    await past(1500);
    await expect(desk().expire()).rejects.toThrow('MEDIA.EXPIRY_INCOMPLETE');
    expect((await sessionOf(fine.uploadId)).state).toBe('expired');
    expect((await sessionOf(unreadable.uploadId)).state).toBe('open');
    files.clear();
    await desk().expire();
    expect((await sessionOf(unreadable.uploadId)).state).toBe('expired');
  });
});

describe('the quarantine bucket', () => {
  it('is refused when it keeps old versions of a file', async () => {
    const settings = {
      endpoint: minio.endpoint,
      region: 'ap-south-1',
      forcePathStyle: true,
      credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
    };
    const Bucket = 'kalakar-test-versioned';
    const s3 = new S3Client(settings);
    const bucket = quarantine(Bucket, settings);
    try {
      await s3.send(new CreateBucketCommand({ Bucket }));
      await expect(bucket.check()).resolves.toBeUndefined();
      for (const Status of ['Enabled', 'Suspended'] as const) {
        await s3.send(
          new PutBucketVersioningCommand({ Bucket, VersioningConfiguration: { Status } }),
        );
        await expect(bucket.check()).rejects.toMatchObject({ code: 'MEDIA.QUARANTINE_VERSIONED' });
      }
    } finally {
      bucket.close();
      s3.destroy();
    }
  });
});
