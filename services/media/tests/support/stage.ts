// Media on real DM-15 (MongoDB 8.0) and MinIO, with a stand-in for Identity. Every person, figure and
// picture is invented (plan §B14). MinIO and MongoDB containers, never AWS or Atlas.
import {
  CreateBucketCommand,
  HeadObjectCommand,
  PutBucketVersioningCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { expect } from '@jest/globals';
import type { MediaIntakeTerms, MediaUploadRequest, StaffContract } from '@kalakar/contracts';
import { createMongo, type ServiceMongo } from '@kalakar/mongo';
import {
  needsElevation,
  type AccessContract,
  type Caller,
  type Decision,
  type Permission,
} from '@kalakar/permissions';
import { toDisplayId, type Id } from '@kalakar/ids';
import { mint, startMinio, startMongo, type TestMinio, type TestMongo } from '@kalakar/testing';
import { intake, type AssetDocument } from '../../src/application/intake.js';
import { intakeRules } from '../../src/application/intake-rules.js';
import { review } from '../../src/application/review.js';
import { uploads } from '../../src/application/uploads.js';
import { withdrawal } from '../../src/application/withdrawal.js';
import { standInCdn } from '../../src/infrastructure/cdn.js';
import { images } from '../../src/infrastructure/images.js';
import { library, type Library } from '../../src/infrastructure/library.js';
import { quarantine } from '../../src/infrastructure/quarantine.js';

export const DATABASE = 'kalakar_media';
export const QUARANTINE = 'kalakar-test-quarantine';
export const MEDIA = 'kalakar-test-media';
const EVERYTHING: readonly Permission[] = [
  'media.upload',
  'media.review',
  'media.withdraw',
  'media.intake.approve',
];

/** Decision 0031's settings, unless a test says otherwise. */
export const v1 = (version: number, over: Partial<MediaIntakeTerms> = {}): MediaIntakeTerms => ({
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

export function mediaStage() {
  let server: TestMongo;
  let minio: TestMinio;
  let mongo: ServiceMongo;
  let root: ServiceMongo;
  let s3: S3Client;
  let held: ReturnType<typeof quarantine>;
  let stored: Library;

  const holds = new Map<string, readonly Permission[]>();
  const real = new Set<string>();
  /** A person who holds exactly these permissions: all of Media's when none are named. */
  const person = (...permissions: Permission[]): Caller => {
    const caller = {
      actor: mint('user').displayId,
      onBehalfOf: null,
      sessionId: mint('user').id,
      correlationId: mint('req').displayId,
    };
    holds.set(caller.actor, permissions.length === 0 ? EVERYTHING : permissions);
    return caller;
  };
  /** The same, but not a test account: what it does is real, and it never meets test data. */
  const realPerson = (...permissions: Permission[]): Caller => {
    const caller = person(...permissions);
    real.add(caller.actor);
    return caller;
  };
  const founder = person();
  const other = person();
  const approvals = new Map<string, string>();
  const access: AccessContract = {
    evaluate(request) {
      const { caller, permission, dualControl } = request;
      if (holds.get(caller.actor)?.includes(permission) !== true) {
        return Promise.resolve<Decision>({ kind: 'deny', reason: 'ACCESS.NOT_HELD' });
      }
      const approved =
        typeof dualControl === 'object' &&
        approvals.get(dualControl.requestId) === dualControl.subjectRef;
      return Promise.resolve<Decision>({
        kind: 'permit',
        authority: {
          context: {
            actor: caller.actor,
            correlationId: caller.correlationId,
            isSynthetic: !real.has(caller.actor),
          },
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
  const rules = () =>
    intakeRules(
      mongo,
      () => access,
      () => staff,
      true,
    );
  const publish = async (over: Partial<MediaIntakeTerms> = {}) => {
    const terms = v1((await latest()) + 1, over);
    const { requestId } = await rules().requestIntakeRule(founder, {
      terms,
      justification: 'Synthetic Media rule',
    });
    await rules().publishIntakeRule(founder, { terms, approvalId: requestId });
  };

  const desk = () => uploads({ mongo, storage: held, access: () => access });
  const pipeline = (over: Partial<Parameters<typeof intake>[0]> = {}) =>
    intake({ mongo, quarantine: held, library: stored, images: images(), ...over });
  /** The sweep, asked as if it were this many minutes from now. Links live 30, plus 5 for clocks. */
  const sweepLater = (minutes: number) =>
    pipeline({ clock: () => new Date(Date.now() + minutes * 60_000) }).sweep();
  const reviews = (over: { library?: Library } = {}) =>
    review({ mongo, library: over.library ?? stored, access: () => access });
  const withdrawals = (
    over: Partial<Pick<Parameters<typeof withdrawal>[0], 'cdn' | 'beforeRecord'>> = {},
  ) => withdrawal({ mongo, library: stored, cdn: standInCdn(), access: () => access, ...over });

  /** Opens a session, sends the file through its signed link as a browser would, and confirms. */
  async function upload(
    file: Buffer,
    over: Partial<MediaUploadRequest> & Pick<MediaUploadRequest, 'contentType'>,
    by: Caller = founder,
  ): Promise<{ assetId: string; url: string; headers: Record<string, string> }> {
    const request: MediaUploadRequest = {
      uploadId: mint('asset').id,
      usage: 'piece_primary',
      subjectId: mint('piece').id,
      depictsPerson: false,
      bytes: file.length,
      ...over,
    };
    const ticket = await desk().openUpload(by, request);
    if (ticket.upload === null) throw new Error('Expected a signed link');
    const sent = await fetch(ticket.upload.url, {
      method: 'PUT',
      headers: ticket.upload.headers,
      body: file,
    });
    expect(sent.status).toBe(200);
    expect(await desk().confirmUpload(by, request.uploadId)).toMatchObject({ state: 'received' });
    const session = await root.db
      .collection<{ _id: string; asset_id: string }>('upload_session')
      .findOne({ _id: request.uploadId });
    if (session === null) throw new Error('Expected the session');
    return { assetId: session.asset_id, url: ticket.upload.url, headers: ticket.upload.headers };
  }

  const assetOf = async (id: string): Promise<AssetDocument> => {
    const found = await root.db.collection<AssetDocument>('asset').findOne({ _id: id });
    if (found === null) throw new Error('Expected the asset');
    return found;
  };
  /** The size of what the quarantine holds for an asset, or null when it holds nothing. */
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

  /** The events Media published about an asset, in the order written (DM-15 §11). */
  const eventsOf = async (assetId: string) =>
    (
      await root.db
        .collection<{
          topic: string;
          aggregate_version: number;
          envelope: {
            event_type: string;
            aggregate_id: string;
            actor: string;
            is_synthetic: boolean;
            payload: Record<string, unknown>;
          };
        }>('outbox')
        .find({
          topic: 'kalakar.platform.media.v1',
          aggregate_id: toDisplayId('asset', assetId as Id<'asset'>),
        })
        .sort({ aggregate_version: 1 })
        .toArray()
    ).map(({ aggregate_version, envelope }) => ({
      type: envelope.event_type,
      version: aggregate_version,
      actor: envelope.actor,
      synthetic: envelope.is_synthetic,
      payload: envelope.payload,
    }));

  return {
    founder,
    other,
    person,
    realPerson,
    access,
    latest,
    approvalSubject: (id: string) => approvals.get(id),
    publish,
    rules,
    desk,
    pipeline,
    sweepLater,
    reviews,
    withdrawals,
    upload,
    assetOf,
    quarantined,
    auditsOf,
    eventsOf,
    get mongo() {
      return mongo;
    },
    get root() {
      return root;
    },
    get s3() {
      return s3;
    },
    get held() {
      return held;
    },
    get stored() {
      return stored;
    },
    get minio() {
      return minio;
    },
    get settings() {
      return {
        endpoint: minio.endpoint,
        region: 'ap-south-1',
        forcePathStyle: true,
        credentials: { accessKeyId: minio.accessKeyId, secretAccessKey: minio.secretAccessKey },
      };
    },
    async start() {
      [server, minio] = await Promise.all([startMongo(['DM-15']), startMinio()]);
      mongo = createMongo({ uri: server.appUri('DM-15', DATABASE), database: DATABASE });
      root = createMongo({ uri: server.rootUri, database: DATABASE });
      s3 = new S3Client(this.settings);
      await s3.send(new CreateBucketCommand({ Bucket: QUARANTINE }));
      await s3.send(new CreateBucketCommand({ Bucket: MEDIA }));
      await s3.send(
        new PutBucketVersioningCommand({
          Bucket: MEDIA,
          VersioningConfiguration: { Status: 'Enabled' },
        }),
      );
      held = quarantine(QUARANTINE, this.settings);
      stored = library(MEDIA, this.settings);
      await publish();
    },
    async stop() {
      held.close();
      stored.close();
      s3.destroy();
      await mongo.close();
      await root.close();
      await Promise.all([server.stop(), minio.stop()]);
    },
  };
}
