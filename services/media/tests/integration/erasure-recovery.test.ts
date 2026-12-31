import { afterAll, beforeAll, expect, it } from '@jest/globals';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  PutBucketVersioningCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { ErasureCompleted } from '@kalakar/events';
import { mint, testContext } from '@kalakar/testing';
import { inspectErasure, type SealedPlan } from '../../src/application/erasure-recovery.js';
import type { UploadSession } from '../../src/application/uploads.js';
import {
  regions,
  versionInventory,
  type ObjectVersion,
} from '../../src/infrastructure/version-inventory.js';
import { gradient, jpeg, png } from '../support/pictures.js';
import { MEDIA, mediaStage } from '../support/stage.js';

// Invented images, two buckets on one disposable server. Only fixture setup
// writes records. No real replication, purge, event handling or approval.
const replica = 'kalakar-sample-replica';
const stage = mediaStage();
beforeAll(async () => {
  await stage.start();
  await stage.s3.send(new CreateBucketCommand({ Bucket: replica }));
  await stage.s3.send(
    new PutBucketVersioningCommand({
      Bucket: replica,
      VersioningConfiguration: { Status: 'Enabled' },
    }),
  );
}, 240_000);
afterAll(() => stage.stop());

async function fixture(disposition: SealedPlan['disposition']) {
  const person = mint('principal');
  const artisan = mint('artisan');
  const draft = ErasureCompleted.create({
    aggregateId: person.displayId,
    context: testContext(),
    payload: {
      principal_id: person.id,
      subject_type: 'artisan',
      subject_ref: artisan.id,
      request_ref: mint('dsar').displayId,
      retention_classes: [],
      carve_outs: [],
      tokens: [],
    },
  });
  const event = { ...draft, recorded_at: draft.occurred_at };
  const sessionId = mint('asset').id;
  const request = {
    uploadId: sessionId,
    subjectId: artisan.id,
    usage: 'artisan_portrait' as const,
    depictsPerson: true,
    likenessPrincipalId: person.id,
    contentType: 'image/jpeg' as const,
  };
  if (disposition === 'unreceived') {
    await stage.desk().openUpload(stage.founder, { ...request, bytes: 10 });
  } else {
    const sample = gradient(128, 128);
    await stage.upload(disposition === 'stored' ? await jpeg(sample) : await png(sample), request);
    await stage.pipeline().process();
    await stage.sweepLater(60);
  }
  const root = stage.root.db;
  const sessions = root.collection<UploadSession>('upload_session');
  const upload = await sessions.findOne({ _id: sessionId });
  if (!upload) throw new Error('Synthetic upload missing');
  const id = upload.asset_id;
  const time = new Date(upload.expires_at.getTime() + 60 * 60_000);
  const fence_id = event.event_id;
  await sessions.updateOne(
    { _id: sessionId },
    {
      $set: {
        fence_id,
        ...(disposition === 'unreceived' && {
          state: 'expired' as const,
          expired_at: time,
          reason_code: 'MEDIA.SESSION_EXPIRED' as const,
        }),
      },
      $inc: { version: 1 },
    },
  );
  const assets = root.collection<{ _id: string; fence_id?: string; version: number }>('asset');
  if (disposition !== 'unreceived') {
    expect((await stage.assetOf(id)).rejection?.stage).toBe(
      disposition === 'stored' ? 'gate' : 'intake',
    );
    await assets.updateOne({ _id: id }, { $set: { fence_id }, $inc: { version: 1 } });
  }
  expect(await stage.quarantined(id)).toBeNull();
  if (disposition === 'stored') {
    const Key = 'master/' + id;
    await stage.s3.send(
      new CopyObjectCommand({ Bucket: replica, Key, CopySource: MEDIA + '/' + Key }),
    );
  }
  const copies = {
    'ap-south-1': versionInventory(stage.s3, MEDIA),
    'ap-south-2': versionInventory(stage.s3, replica),
  };
  const objects: ObjectVersion[] = [];
  for (const region of regions) {
    for (const row of await copies[region].versions(id)) objects.push({ ...row, region });
  }
  const plan: SealedPlan = {
    _id: mint('asset').id,
    asset_id: id,
    session_id: sessionId,
    trigger_event_id: fence_id,
    is_synthetic: true,
    disposition,
    session_version: upload.version + 1,
    objects,
    primary_bucket: MEDIA,
    replica_bucket: replica,
    multipart_closed_at: time,
    quarantine_empty_at: time,
    replication_drained_at: time,
    sealed_at: time,
  };
  const plans = root.collection<SealedPlan>('purge_plan');
  await plans.insertOne(plan);
  const inspect = (sources = copies) => inspectErasure(stage.mongo, event, id, sources, time);
  return { id, plans, plan, event, time, assets, inspect, copies };
}

it.each(['unreceived', 'no_master', 'stored'] as const)(
  'reads the sealed %s plan twice without a completion and stops on a late version',
  async (kind) => {
    const { id, plans, plan, event, time, inspect, copies } = await fixture(kind);
    const expected = { disposition: kind, remaining: kind === 'stored' ? 2 : 0 };
    expect(await inspect()).toEqual(expected);
    expect(await inspect()).toEqual(expected);
    expect(await plans.findOne({ asset_id: id })).toEqual(plan);
    expect(await stage.root.db.collection('purge_record').countDocuments({ asset_id: id })).toBe(0);
    await expect(
      inspectErasure(stage.mongo, { ...event, event_id: mint('evt').id }, id, copies, time),
    ).rejects.toThrow('inconsistent');
    await expect(inspect({ ...copies, 'ap-south-1': copies['ap-south-2'] })).rejects.toThrow(
      'destination',
    );
    await stage.s3.send(
      new PutObjectCommand({ Bucket: replica, Key: 'master/' + id, Body: 'late synthetic copy' }),
    );
    await expect(inspect()).rejects.toThrow('unexpected');
  },
  60_000,
);

it('refuses a changed asset across storage reads even when the new fence still matches', async () => {
  const { id, inspect, copies, assets } = await fixture('stored');
  const last = copies['ap-south-2'];
  await expect(
    inspect({
      ...copies,
      'ap-south-2': {
        bucket: last.bucket,
        versions: async (asset) => {
          const rows = await last.versions(asset);
          await assets.updateOne({ _id: id }, { $inc: { version: 1 } });
          return rows;
        },
      },
    }),
  ).rejects.toThrow('evidence changed');
}, 60_000);

it('checks both sides of the receipt and never infers absence from an unrelated asset ID', async () => {
  const closed = await fixture('unreceived');
  const stored = await fixture('stored');
  const assets = stage.root.db.collection<{ _id: string; upload_session_id: string }>('asset');
  await assets.updateOne(
    { _id: stored.id },
    { $set: { upload_session_id: closed.plan.session_id } },
  );
  await expect(closed.inspect()).rejects.toThrow('unreceived');
  await expect(stored.inspect()).rejects.toThrow('receipt');
}, 60_000);
