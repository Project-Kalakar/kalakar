import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConsentRecorded, ConsentWithdrawn, rfc3339 } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import { mint } from '@kalakar/testing';
import type { Library } from '../../src/infrastructure/library.js';
import { gradient, jpeg } from '../support/pictures.js';
import { mediaStage } from '../support/stage.js';

// DM-15 §11: four events on kalakar.platform.media.v1, three of them published here (AssetErased
// waits for task 2.51). Each is written in the transaction that changes the asset. Invented people.
const stage = mediaStage();
const { founder, other, person, upload, pipeline, reviews, withdrawals, assetOf, eventsOf } = stage;
const uploader = person('media.upload');

beforeAll(() => stage.start(), 240_000);
afterAll(() => stage.stop());

const ref = (assetId: string) => toDisplayId('asset', assetId as Id<'asset'>);
async function sent(
  width: number,
  height: number,
  over: Parameters<typeof upload>[1] = { contentType: 'image/jpeg' },
) {
  const { assetId } = await upload(await jpeg(gradient(width, height)), over, uploader);
  await pipeline().process();
  return assetId;
}

describe('the pipeline', () => {
  it('announces a rejection at intake and at the gate, and nothing for what waits or is filed', async () => {
    const gated = await sent(1300, 1000);
    const { assetId: broken } = await upload(
      Buffer.from('not a picture'),
      { contentType: 'image/png' },
      uploader,
    );
    const waiting = await sent(1300, 1100);
    const filed = await sent(400, 300, { contentType: 'image/jpeg', usage: 'qc_finding' });
    await pipeline().process();
    const gate = await assetOf(gated);
    expect(await eventsOf(gated)).toEqual([
      {
        type: 'AssetRejected',
        version: gate.version,
        actor: 'system:media.pipeline',
        synthetic: true,
        payload: {
          usage: 'piece_primary',
          subject_kind: 'piece',
          subject_id: gate.subject_id,
          stage: 'gate',
          reason_codes: ['MEDIA.RESOLUTION_BELOW_FLOOR'],
          aggregate_version: gate.version,
        },
      },
    ]);
    expect(await eventsOf(broken)).toMatchObject([
      {
        type: 'AssetRejected',
        payload: { stage: 'intake', reason_codes: ['MEDIA.UNSUPPORTED_FORMAT'] },
      },
    ]);
    expect(await eventsOf(waiting)).toEqual([]);
    expect(await eventsOf(filed)).toEqual([]);
  }, 120_000);
});

describe('review', () => {
  it('announces an approval with its public path and profiles, and a rejection with its reasons', async () => {
    const [approved, rejected] = [await sent(1300, 1100), await sent(1300, 1100)];
    await reviews().decideAsset(other, { assetRef: ref(approved), decision: 'approve' });
    await reviews().decideAsset(other, {
      assetRef: ref(rejected),
      decision: 'reject',
      reasonCodes: ['MEDIA.MISREPRESENTS_OBJECT'],
    });
    const asset = await assetOf(approved);
    expect(await eventsOf(approved)).toEqual([
      {
        type: 'AssetApproved',
        version: asset.version,
        actor: other.actor,
        synthetic: true,
        payload: {
          usage: 'piece_primary',
          subject_kind: 'piece',
          subject_id: asset.subject_id,
          cdn_prefix: `pub/${approved}/`,
          profiles: ['card', 'detail', 'thumb', 'tiny', 'zoom'],
          aggregate_version: asset.version,
        },
      },
    ]);
    expect(await eventsOf(rejected)).toMatchObject([
      {
        type: 'AssetRejected',
        actor: other.actor,
        payload: { stage: 'review', reason_codes: ['MEDIA.MISREPRESENTS_OBJECT'] },
      },
    ]);
  }, 120_000);

  it('of two people at once, announces only the decision that was kept', async () => {
    const assetId = await sent(1300, 1100);
    let rejected: Promise<unknown> | undefined;
    const slow: Library = {
      ...stage.stored,
      publish: async (from, to) => {
        rejected ??= reviews().decideAsset(other, {
          assetRef: ref(assetId),
          decision: 'reject',
          reasonCodes: ['MEDIA.WRONG_SUBJECT'],
        });
        await rejected;
        await stage.stored.publish(from, to);
      },
    };
    await expect(
      reviews({ library: slow }).decideAsset(founder, {
        assetRef: ref(assetId),
        decision: 'approve',
      }),
    ).rejects.toMatchObject({ code: 'MEDIA.ASSET_CHANGED' });
    expect((await eventsOf(assetId)).map(({ type }) => type)).toEqual(['AssetRejected']);
  }, 120_000);
});

describe('withdrawal', () => {
  it('is announced with its reason, by staff or by the consent consumer', async () => {
    const replaced = await sent(1300, 1100);
    await reviews().decideAsset(other, { assetRef: ref(replaced), decision: 'approve' });
    await withdrawals().withdrawAsset(founder, {
      assetRef: ref(replaced),
      reasonCode: 'MEDIA.REPLACED',
    });
    expect(
      (await eventsOf(replaced)).map(({ type, actor, payload }) => [
        type,
        actor,
        payload['reason_code'],
      ]),
    ).toEqual([
      ['AssetApproved', other.actor, undefined],
      ['AssetWithdrawn', founder.actor, 'MEDIA.REPLACED'],
    ]);

    const principal = newId('principal');
    const consent = (event: typeof ConsentRecorded, seq: number) => ({
      ...event.create({
        aggregateId: toDisplayId('principal', principal),
        payload: {
          principal_id: principal,
          subject_type: 'artisan',
          subject_ref: mint('artisan').id,
          purpose_code: 'likeness',
          notice_version: 1,
          channel: 'field_paper',
          consent_seq: seq,
        },
        context: { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true },
      }),
      recorded_at: rfc3339(new Date()),
    });
    await withdrawals().likeness.handle(consent(ConsentRecorded, 1));
    const portrait = await sent(1300, 1100, {
      contentType: 'image/jpeg',
      usage: 'artisan_portrait',
      subjectId: mint('artisan').id,
      depictsPerson: true,
      likenessPrincipalId: principal,
    });
    await reviews().decideAsset(other, { assetRef: ref(portrait), decision: 'approve' });
    await withdrawals().likeness.handle(consent(ConsentWithdrawn, 2));
    const events = await eventsOf(portrait);
    expect(events.map(({ type, actor }) => [type, actor])).toEqual([
      ['AssetApproved', other.actor],
      ['AssetWithdrawn', 'system:media.likeness_consumer'],
    ]);
    expect(events[1]?.payload).toMatchObject({
      usage: 'artisan_portrait',
      subject_kind: 'artisan',
      reason_code: 'MEDIA.CONSENT_WITHDRAWN',
    });
    // Never the person in the picture, never who uploaded it (DM-15 E07).
    const text = JSON.stringify(events);
    expect(text).not.toContain(principal);
    expect(text).not.toContain(uploader.actor);
  }, 180_000);
});
