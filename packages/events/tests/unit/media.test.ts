import { expect, it } from '@jest/globals';
import { newId, toDisplayId } from '@kalakar/ids';
import { AssetApproved, AssetRejected, AssetWithdrawn, EventError } from '../../src/index.js';

const id = newId('asset');
const info = {
  aggregateId: toDisplayId('asset', id),
  context: {
    actor: toDisplayId('user', newId('user')),
    correlationId: toDisplayId('req', newId('req')),
    isSynthetic: true,
  },
};
const subject = {
  media_kind: 'video',
  usage: 'piece_video',
  subject_kind: 'piece',
  subject_id: newId('piece'),
} as const;
const input: Parameters<typeof AssetApproved.create>[0] = {
  ...info,
  payload: { ...subject, cdn_prefix: `pub/${id}/`, profiles: ['720p', '480p', 'poster'] },
};
const draft = AssetApproved.create(input);
const delivered = { ...draft, recorded_at: draft.occurred_at };
it('carries exactly the poster and renditions and admits the original pictures', () => {
  expect(AssetApproved.read(delivered)).toEqual(input.payload);
  const legacy = {
    usage: 'piece_primary',
    subject_kind: 'piece',
    subject_id: subject.subject_id,
    cdn_prefix: `pub/${id}/`,
    profiles: ['tiny'],
  };
  expect(AssetApproved.read({ ...delivered, event_version: 1, payload: legacy })).toEqual(legacy);
  expect(
    AssetApproved.read({
      ...delivered,
      payload: { ...input.payload, usage: 'artisan_at_work', subject_kind: 'artisan' },
    }).media_kind,
  ).toBe('video');
  for (const event of [AssetApproved, AssetRejected, AssetWithdrawn])
    expect(event.eventVersion).toBe(2);
  expect(
    AssetWithdrawn.create({ ...info, payload: { ...subject, reason_code: 'MEDIA.TAKEDOWN' } })
      .payload,
  ).toMatchObject(subject);
  expect(
    AssetRejected.create({
      ...info,
      payload: { ...subject, stage: 'review', reason_codes: ['MEDIA.AUDIBLE_NAME'] },
    }).payload,
  ).toMatchObject(subject);
});
it('refuses mislabelled approvals on creation and replay', () => {
  expect(() =>
    AssetApproved.create({ ...input, payload: { ...input.payload, usage: 'piece_primary' } }),
  ).toThrow(EventError);
  expect(() => AssetApproved.read({ ...delivered, event_version: 1 })).toThrow(EventError);
  for (const changes of [
    { usage: 'piece_primary' },
    { subject_kind: 'artisan' },
    { usage: 'artisan_at_work' },
    { profiles: ['poster'] },
    { profiles: ['poster', 'poster', '720p'] },
    { profiles: ['poster', '720p', '480p', 'tiny'] },
    { media_kind: 'image', profiles: ['card'] },
    { media_kind: 'image', usage: 'work_in_progress' },
    { media_kind: 'image', usage: 'artisan_at_work', profiles: ['tiny'] },
  ])
    expect(() =>
      AssetApproved.read({ ...delivered, payload: { ...delivered.payload, ...changes } }),
    ).toThrow(EventError);
});
