import { expect, it } from '@jest/globals';
import {
  GetBucketVersioningCommand,
  type ListObjectVersionsCommand,
  type S3Client,
  type ListObjectVersionsCommandOutput,
} from '@aws-sdk/client-s3';
import { checkEvidence, type SealedPlan } from '../../src/application/erasure-recovery.js';
import { ErasureCompleted } from '@kalakar/events';
import { mint, testContext } from '@kalakar/testing';
import { planErasure, remainingVersions } from '../../src/application/erasure-inventory.js';
import type { VideoAsset } from '../../src/domain/video.js';
import type { AssetDocument } from '../../src/domain/asset.js';
import {
  versionInventory,
  owned,
  type RegionalInventory,
} from '../../src/infrastructure/version-inventory.js';

const person = mint('principal');
const id = mint('asset').id;
const draft = ErasureCompleted.create({
  aggregateId: person.displayId,
  context: testContext(),
  payload: {
    principal_id: person.id,
    subject_type: 'artisan',
    subject_ref: mint('artisan').id,
    request_ref: mint('dsar').displayId,
    tokens: [],
    retention_classes: [],
    carve_outs: [],
  },
});
const event = { ...draft, recorded_at: draft.occurred_at };
const asset: AssetDocument = {
  _id: id,
  upload_session_id: id,
  usage: 'artisan_portrait',
  media_kind: 'image',
  subject_kind: 'artisan',
  subject_id: mint('artisan').id,
  depicts_person: true,
  likeness_principal_id: person.id,
  uploaded_by: mint('user').displayId,
  rule_version: 1,
  state: 'withdrawn',
  received_at: new Date(),
  quarantine_purged_at: new Date(),
  master: {
    key: 'master/' + id,
    sha256: 'a'.repeat(64),
    bytes: 1,
    content_type: 'image/jpeg',
    width_px: 1,
    height_px: 1,
  },
  variants: [
    {
      profile: 'tiny',
      format: 'webp',
      key: 'variant/' + id + '/tiny.webp',
      width_px: 1,
      height_px: 1,
      bytes: 1,
      is_watermarked: false,
    },
  ],
  version: 7,
  is_synthetic: true,
  created_at: new Date(),
  updated_at: new Date(),
};
const rows = [
  'master/' + id,
  'variant/' + id + '/tiny.webp',
  'pub/' + id + '/tiny.webp',
  'pub/' + id + '/wide.jpeg',
].map((key) => ({ key, version_id: 'sample', marker: false }));
function copy(bucket: string, versions = rows): RegionalInventory {
  return {
    bucket,
    versions: (assetId) => {
      expect(assetId).toBe(id);
      return Promise.resolve(versions);
    },
  };
}
const primary = copy('first');
const secondary = copy('second');
const copies = { 'ap-south-1': primary, 'ap-south-2': secondary };
it('requires the exact event and person, a closed quarantine, no publication and two distinct buckets', async () => {
  for (const change of [
    { event_type: 'ConsentWithdrawn' },
    { event_version: 2 },
    { event_id: 'bad' as typeof event.event_id },
    { aggregate_type: 'asset' },
    { is_synthetic: false },
    { aggregate_id: mint('principal').displayId },
  ]) {
    await expect(planErasure({ ...event, ...change }, asset, copies)).rejects.toThrow();
  }
  for (const change of [
    { likeness_principal_id: mint('principal').id },
    { depicts_person: false },
    { state: 'approved' },
    { state: 'received' },
    { variants: [] },
    { variants: [{ ...asset.variants?.[0], key: 'variant/' + id + '/wide.jpeg' }] },
    { master: { ...asset.master, key: 'other' } },
    { quarantine_purged_at: undefined },
  ]) {
    await expect(
      planErasure(event, { ...asset, ...change } as AssetDocument, copies),
    ).rejects.toThrow();
  }
  await expect(planErasure(event, asset, { ...copies, 'ap-south-1': secondary })).rejects.toThrow(
    'two media buckets',
  );
});
it('requires every key in both regions, with an actual version underneath each marker', async () => {
  const plan = await planErasure(event, asset, {
    ...copies,
    'ap-south-1': copy(
      'first',
      rows.map((row) => ({ ...row, private: person.id })),
    ),
  });
  const filed = { ...asset, state: 'filed' as const };
  const privateRows = rows.filter((row) => !row.key.startsWith('pub/'));
  expect(
    (
      await planErasure(event, filed, {
        'ap-south-1': copy('one', privateRows),
        'ap-south-2': copy('two', privateRows),
      })
    ).objects,
  ).toHaveLength(4);
  expect(plan).toEqual({
    asset: id,
    revision: 7,
    trigger: event.event_id,
    buckets: { 'ap-south-1': 'first', 'ap-south-2': 'second' },
    objects: [
      ...rows.map((item) => ({ ...item, region: 'ap-south-1' })),
      ...rows.map((item) => ({ ...item, region: 'ap-south-2' })),
    ],
  });
  expect(JSON.stringify(plan)).not.toContain(person.id);
  for (const item of rows) {
    const less = rows.filter((row) => row !== item);
    await expect(
      planErasure(event, asset, { ...copies, 'ap-south-1': copy('one', less) }),
    ).rejects.toThrow('missing regional');
    await expect(
      planErasure(event, asset, {
        ...copies,
        'ap-south-2': copy('two', [...less, { ...item, marker: true }]),
      }),
    ).rejects.toThrow('missing regional');
    if (!item.key.endsWith('wide.jpeg'))
      await expect(
        planErasure(event, asset, {
          'ap-south-1': copy('one', less),
          'ap-south-2': copy('two', less),
        }),
      ).rejects.toThrow('missing regional');
  }
  for (const key of [
    'master/' + id + '-other',
    'pub/' + id + '/../file',
    'variant/' + mint('asset').id + '/tiny.webp',
    'raw/' + id,
  ]) {
    const bad = [...rows, { key, version_id: 'version', marker: false }];
    await expect(
      planErasure(event, asset, { ...copies, 'ap-south-1': copy('one', bad) }),
    ).rejects.toThrow('unsafe');
  }
  await expect(
    planErasure(event, asset, { ...copies, 'ap-south-1': copy('one', [...rows, ...rows]) }),
  ).rejects.toThrow('duplicate');
});
function listing(pages: Partial<ListObjectVersionsCommandOutput>[], status = 'Enabled') {
  const sent: ListObjectVersionsCommand[] = [];
  const client = {
    send: (command: ListObjectVersionsCommand | GetBucketVersioningCommand) => {
      if (command instanceof GetBucketVersioningCommand) return Promise.resolve({ Status: status });
      sent.push(command);
      return Promise.resolve(pages.shift() ?? { IsTruncated: false });
    },
  };
  return { sent, inventory: versionInventory(client as unknown as S3Client, 'sample') };
}
it('follows both pagination markers and refuses an ambiguous or unsafe response', async () => {
  const key = 'master/' + id;
  const first = {
    IsTruncated: true,
    NextKeyMarker: key,
    NextVersionIdMarker: 'one',
    Versions: [{ Key: key, VersionId: 'one' }],
  };
  const { inventory, sent } = listing([
    first,
    { IsTruncated: false, DeleteMarkers: [{ Key: key, VersionId: 'two' }] },
  ]);
  expect(await inventory.versions(id)).toEqual([
    { key, version_id: 'one', marker: false },
    { key, version_id: 'two', marker: true },
  ]);
  expect(sent.map((c) => c.input)).toEqual([
    { Bucket: 'sample', Prefix: key },
    { Bucket: 'sample', Prefix: key, KeyMarker: key, VersionIdMarker: 'one' },
    { Bucket: 'sample', Prefix: 'variant/' + id + '/' },
    { Bucket: 'sample', Prefix: 'pub/' + id + '/' },
  ]);
  await expect(inventory.versions('../')).rejects.toThrow('invalid asset');
  await expect(listing([], 'Suspended').inventory.versions(id)).rejects.toThrow('not versioned');
  for (const bad of [
    [{}],
    [first, first],
    [{ IsTruncated: true, NextKeyMarker: key }],
    [{ ...first, NextKeyMarker: 'other' }],
    ...['', 'null', ' '].map((VersionId) => [{ ...first, Versions: [{ Key: key, VersionId }] }]),
    [{ ...first, Versions: [{ Key: key + '-foreign', VersionId: 'one' }] }],
  ]) {
    await expect(listing(bad).inventory.versions(id)).rejects.toThrow();
  }
});

it('requires all three video outputs in both regions and never confuses a poster with a rendition', async () => {
  const files = ['720p.mp4', '480p.mp4', 'poster.jpeg'];
  const key = (file: string) => 'variant/' + id + '/' + file;
  const video = {
    ...asset,
    media_kind: 'video' as const,
    master: { key: 'master/' + id },
    outputs: {
      hd: { key: key('720p.mp4') },
      sd: { key: key('480p.mp4') },
      poster: { key: key('poster.jpeg') },
    },
  };
  const all = [
    'master/' + id,
    ...files.map(key),
    ...files.map((file) => 'pub/' + id + '/' + file),
  ].map((k) => ({ key: k, version_id: 'synthetic', marker: false }));
  for (const file of [
    '720p.jpeg',
    'poster.mp4',
    '720pXmp4',
    '1080p.mp4',
    '../poster.jpeg',
    'poster.jpeg/extra',
  ])
    expect(owned(id, key(file))).toBe(false);
  const inventory = { 'ap-south-1': copy('a', all), 'ap-south-2': copy('b', all) };
  await expect(planErasure(event, video, inventory)).resolves.toMatchObject({ asset: id });
  for (const missing of all)
    await expect(
      planErasure(event, video, {
        ...inventory,
        'ap-south-1': copy(
          'a',
          all.filter((o) => o !== missing),
        ),
      }),
    ).rejects.toThrow('missing regional copy');
  for (const missing of all) {
    // Both listings can agree while omitting a required file.
    const partial = all.filter((o) => o !== missing);
    await expect(
      planErasure(event, video, {
        'ap-south-1': copy('a', partial),
        'ap-south-2': copy('b', partial),
      }),
    ).rejects.toThrow('missing regional copy');
  }
  for (const name of ['hd', 'sd', 'poster'])
    await expect(
      planErasure(
        event,
        { ...video, outputs: { ...video.outputs, [name]: { key: 'wrong' } } },
        inventory,
      ),
    ).rejects.toThrow('video key');
});

it('resumes a read-only inventory after each partial step and stops on late replication or changed markers', async () => {
  const history = [
    ...rows,
    ...rows.map((o) => ({ ...o, version_id: 'past' })),
    { key: 'master/' + id, version_id: 'gone', marker: true },
  ];
  const stores = { 'ap-south-1': copy('first', history), 'ap-south-2': copy('second', history) };
  const plan = await planErasure(event, asset, stores);
  const before = JSON.stringify(plan);
  for (let n = 0; n <= plan.objects.length; n++) {
    const left = plan.objects.slice(n);
    expect(
      await remainingVersions(plan, {
        'ap-south-1': copy(
          'first',
          left.filter((o) => o.region === 'ap-south-1'),
        ),
        'ap-south-2': copy(
          'second',
          left.filter((o) => o.region === 'ap-south-2'),
        ),
      }),
    ).toEqual(left);
  }
  expect(JSON.stringify(plan)).toBe(before);
  const extra = { key: 'master/' + id, version_id: 'late', marker: false };
  await expect(
    remainingVersions(plan, {
      ...stores,
      'ap-south-2': copy('second', [{ ...extra, version_id: 'gone' }]),
    }),
  ).rejects.toThrow('unexpected');
  for (const unexpected of [
    extra,
    { ...extra, version_id: 'gone' },
    { ...extra, version_id: 'sample' },
  ])
    await expect(
      remainingVersions(plan, {
        ...stores,
        'ap-south-2': copy('second', [...history, unexpected]),
      }),
    ).rejects.toThrow('unexpected');
  await expect(remainingVersions(plan, { ...stores, 'ap-south-1': copy('wrong') })).rejects.toThrow(
    'destination',
  );
  for (const changed of [
    { asset: 'bad' },
    { trigger: 'bad' },
    { buckets: { 'ap-south-1': 'first', 'ap-south-2': 'first' } },
    { objects: [...plan.objects, ...plan.objects] },
    ...['late entry', 'null', ''].map((version_id) => ({
      objects: [{ ...extra, version_id, region: 'ap-south-1' as const }],
    })),
    { objects: [{ ...extra, key: 'other', region: 'ap-south-2' as const }] },
  ])
    await expect(remainingVersions({ ...plan, ...changed }, stores)).rejects.toThrow('invalid');
});

it('refuses an incomplete stored plan even when both live listings are empty', async () => {
  const plan = await planErasure(event, asset, copies);
  const empty = { 'ap-south-1': copy('first', []), 'ap-south-2': copy('second', []) };
  await expect(remainingVersions(plan, empty)).resolves.toEqual([]);
  for (const objects of [
    [],
    plan.objects.filter((o) => !o.key.startsWith('master/')),
    plan.objects.filter((o) => o.region === 'ap-south-1'),
    plan.objects.filter((o) => o.region === 'ap-south-1' || !o.key.endsWith('wide.jpeg')),
    plan.objects.map((o) => (o.region === 'ap-south-1' ? { ...o, marker: true } : o)),
  ]) {
    await expect(remainingVersions({ ...plan, objects }, empty)).rejects.toThrow('invalid');
  }
});

it('validates the original revision, destinations and version markers independently of live rows', async () => {
  const plan = await planErasure(event, asset, copies);
  const empty = { 'ap-south-1': copy('first', []), 'ap-south-2': copy('second', []) };
  for (const revision of [0, -1, 1.5, 2147483648, NaN]) {
    await expect(remainingVersions({ ...plan, revision }, empty)).rejects.toThrow('invalid');
    await expect(planErasure(event, { ...asset, version: revision }, copies)).rejects.toThrow(
      'revision',
    );
  }
  const blank = { ...copies, 'ap-south-1': copy(' ') };
  await expect(planErasure(event, asset, blank)).rejects.toThrow('buckets');
  await expect(
    remainingVersions({ ...plan, buckets: { ...plan.buckets, 'ap-south-1': ' ' } }, blank),
  ).rejects.toThrow('invalid');
  const bad = {
    key: 'master/' + id,
    version_id: 'unlisted',
    marker: undefined as unknown as boolean,
  };
  const corrupt = { ...copies, 'ap-south-1': copy('first', [...rows, bad]) };
  await expect(planErasure(event, asset, corrupt)).rejects.toThrow('unsafe');
  await expect(remainingVersions(plan, corrupt)).rejects.toThrow('unexpected');
  const enriched = plan.objects.map((o) => ({ ...o, private: person.id }));
  expect(await remainingVersions({ ...plan, objects: enriched }, copies)).toEqual(plan.objects);
  for (const change of [{ marker: 0 }, { key: 42 }, { version_id: ['unknown'] }]) {
    const objects = plan.objects.map((o) => ({
      ...o,
      ...change,
    })) as unknown as typeof plan.objects;
    await expect(remainingVersions({ ...plan, objects }, empty)).rejects.toThrow('invalid');
  }
});

const hour = 3600_000;
const asOf = new Date();
const before = new Date(asOf.getTime() - hour);
const later = new Date(asOf.getTime() + hour);
function evidence() {
  const stored = {
    ...asset,
    received_at: before,
    quarantine_purged_at: before,
    fence_id: event.event_id,
  };
  const upload = {
    _id: stored.upload_session_id,
    asset_id: stored._id,
    state: 'received',
    version: 4,
    media_kind: 'image',
    usage: 'artisan_portrait',
    subject_kind: 'artisan',
    subject_id: stored.subject_id,
    uploaded_by: stored.uploaded_by,
    rule_version: stored.rule_version,
    is_synthetic: true,
    depicts_person: true,
    likeness_principal_id: person.id,
    fence_id: event.event_id,
    opened_at: before,
    received_at: before,
    expires_at: before,
    declared_content_type: 'image/jpeg',
    declared_bytes: 1,
    max_bytes: 1,
    lifetime_seconds: 1,
  } as const;
  const plan: SealedPlan = {
    _id: mint('asset').id,
    asset_id: stored._id,
    session_id: upload._id,
    session_version: upload.version,
    trigger_event_id: event.event_id,
    disposition: 'stored',
    is_synthetic: true,
    primary_bucket: 'first',
    replica_bucket: 'second',
    objects: [
      ...rows.map((row) => ({ ...row, region: 'ap-south-1' as const })),
      ...rows.map((row) => ({ ...row, region: 'ap-south-2' as const })),
    ],
    multipart_closed_at: before,
    quarantine_empty_at: before,
    replication_drained_at: asOf,
    sealed_at: asOf,
  };
  return { asset: stored, upload, plan };
}

it('ties stored evidence to the event, its two fences and the complete receipt before comparing versions', () => {
  const sample = evidence();
  const { plan, upload, asset: stored } = sample;
  expect(() => checkEvidence(event, sample, asOf)).not.toThrow();
  // Keep all three saved records consistent. Change only the incoming envelope.
  for (const change of [{ event_id: mint('evt').id }, { is_synthetic: false }]) {
    expect(() => checkEvidence({ ...event, ...change }, sample, asOf)).toThrow(
      'inconsistent erasure session',
    );
  }
  if (!stored.master) throw new Error('Expected sample master');
  const other = mint('asset').id;
  for (const change of [
    { session_id: other },
    { disposition: 'unknown' as SealedPlan['disposition'] },
    { trigger_event_id: other },
    { session_version: 3 },
    { is_synthetic: false },
    { multipart_closed_at: asOf },
    { quarantine_empty_at: later },
    { replication_drained_at: later },
    { sealed_at: before },
    { sealed_at: later },
    { quarantine_empty_at: new Date(NaN) },
    { disposition: 'unreceived' as const },
    { disposition: 'no_master' as const },
  ])
    expect(() => checkEvidence(event, { ...sample, plan: { ...plan, ...change } }, asOf)).toThrow(
      'inconsistent',
    );
  for (const change of [
    { asset_id: other },
    { fence_id: other },
    { purge_record_id: other },
    { is_synthetic: false },
    { depicts_person: false },
    { likeness_principal_id: other },
    { expires_at: asOf },
    { version: 5 },
    { subject_id: other },
    { rule_version: 2 },
    { uploaded_by: 'different' },
    { opened_at: asOf },
    { received_at: asOf },
    { state: 'expired' as const },
  ])
    expect(() =>
      checkEvidence(event, { ...sample, upload: { ...upload, ...change } }, asOf),
    ).toThrow('inconsistent');
  for (const change of [
    { _id: other },
    { upload_session_id: other },
    { fence_id: other },
    { is_synthetic: false },
    { depicts_person: false },
    { likeness_principal_id: other },
    { quarantine_purged_at: later },
    { usage: 'different' },
    { subject_kind: 'piece' },
    { master: { ...stored.master, key: 'master/' + other } },
    { state: 'approved' as const },
    { state: 'received' as const },
    { received_at: asOf },
  ])
    expect(() =>
      checkEvidence(event, { ...sample, asset: { ...stored, ...change } }, asOf),
    ).toThrow('inconsistent');
  for (const row of rows.slice(0, 3)) {
    const objects = plan.objects.filter((o) => o.key !== row.key);
    expect(() => checkEvidence(event, { ...sample, plan: { ...plan, objects } }, asOf)).toThrow(
      'missing sealed file',
    );
  }
});

it('never substitutes an empty disposition for a received file or a missing receipt', () => {
  const sample = evidence();
  const { plan, upload, asset: stored } = sample;
  const expired: Parameters<typeof checkEvidence>[1]['upload'] = {
    ...upload,
    state: 'expired',
    expired_at: before,
    reason_code: 'MEDIA.SESSION_EXPIRED',
  };
  delete expired.received_at;
  const unreceived = { ...plan, objects: [], disposition: 'unreceived' as const };
  const check = (changes: Partial<Parameters<typeof checkEvidence>[1]>) => () =>
    checkEvidence(event, { plan: unreceived, upload: expired, asset: null, ...changes }, asOf);
  expect(check({})).not.toThrow();
  for (const bad of [
    { asset: stored },
    { upload },
    { upload: { ...expired, expired_at: later } },
    { upload: { ...expired, state: 'open' as const } },
    { upload: { ...expired, received_at: before } },
    { plan: { ...unreceived, objects: plan.objects } },
  ])
    expect(check(bad)).toThrow('unreceived');

  if (!stored.master || !stored.variants) throw new Error('Missing sample');
  const rejected = {
    ...stored,
    state: 'rejected' as const,
    rejection: {
      stage: 'intake' as const,
      decided_by: 'system:media.pipeline',
      decided_at: before,
      reason_codes: ['MEDIA.UNSUPPORTED_FORMAT'],
    },
  };
  delete rejected.master;
  delete rejected.variants;
  const failed = {
    plan: { ...unreceived, disposition: 'no_master' as const },
    asset: rejected,
    upload,
  };
  expect(check(failed)).not.toThrow();
  expect(check({ ...failed, asset: null })).toThrow('receipt');
  expect(check({ ...failed, plan: { ...failed.plan, objects: plan.objects } })).toThrow(
    'intake rejection',
  );
  for (const change of [
    { master: stored.master },
    { variants: stored.variants },
    { state: 'filed' as const },
    { rejection: { ...rejected.rejection, stage: 'gate' as const } },
  ]) {
    expect(check({ ...failed, asset: { ...rejected, ...change } })).toThrow('intake rejection');
  }
});

it('distinguishes a failed video gate from a missing rendition on a reviewable video', () => {
  const sample = evidence();
  const { plan } = sample;
  const upload = {
    ...sample.upload,
    media_kind: 'video' as const,
    usage: 'piece_video' as const,
    subject_kind: 'piece' as const,
    declared_content_type: 'video/mp4' as const,
    video: {
      max_bytes: 1,
      min_short_edge_px: 720,
      max_duration_ms: 1,
      detector_version: 'synthetic',
    },
  };
  const gate = {
    ...sample.asset,
    media_kind: upload.media_kind,
    usage: upload.usage,
    subject_kind: upload.subject_kind,
    state: 'rejected' as const,
    rejection: {
      stage: 'gate' as const,
      decided_by: 'system:media.pipeline',
      decided_at: before,
      reason_codes: ['MEDIA.SIZE_EXCEEDED'],
    },
  };
  delete gate.variants;
  delete gate.gate_results;
  const masterOnly = { ...plan, objects: plan.objects.filter((o) => o.key === 'master/' + id) };
  const input = { upload, plan: masterOnly, asset: gate as unknown as VideoAsset };
  expect(checkEvidence(event, input, asOf)).toBe(gate);
  const review = { ...input, asset: { ...input.asset, state: 'awaiting_review' as const } };
  delete review.asset.rejection;
  expect(() => checkEvidence(event, review, asOf)).toThrow('missing video outputs');
});
