import { expect, it } from '@jest/globals';
import {
  GetBucketVersioningCommand,
  type ListObjectVersionsCommand,
  type S3Client,
  type ListObjectVersionsCommandOutput,
} from '@aws-sdk/client-s3';
import { ErasureCompleted } from '@kalakar/events';
import { mint, testContext } from '@kalakar/testing';
import { planErasure, remainingVersions } from '../../src/application/erasure-inventory.js';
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
