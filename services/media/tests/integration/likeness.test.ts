import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { ConsentRecorded, ConsentWithdrawn, rfc3339, type Envelope } from '@kalakar/events';
import { newId, toDisplayId, type Id } from '@kalakar/ids';
import { NotPermitted } from '@kalakar/permissions';
import { mint } from '@kalakar/testing';
import type { Cdn } from '../../src/infrastructure/cdn.js';
import { gradient, jpeg } from '../support/pictures.js';
import { MEDIA, mediaStage } from '../support/stage.js';

// DM-15 §09: a person in a picture, consented at approval, and withdrawn when they take it back.
// The vault's events are built here as it would send them; every person is invented.
const stage = mediaStage();
const { founder, other, person, upload, pipeline, reviews, withdrawals, assetOf, auditsOf } = stage;
const uploader = person('media.upload');

beforeAll(() => stage.start(), 240_000);
afterAll(() => stage.stop());

const ref = (assetId: string) => toDisplayId('asset', assetId as Id<'asset'>);
const consent = (
  kind: 'recorded' | 'withdrawn',
  principal: string,
  seq: number,
  purpose = 'likeness',
): Envelope => ({
  ...(kind === 'recorded' ? ConsentRecorded : ConsentWithdrawn).create({
    aggregateId: toDisplayId('principal', principal as Id<'principal'>),
    payload: {
      principal_id: principal,
      subject_type: 'artisan',
      subject_ref: mint('artisan').id,
      purpose_code: purpose,
      notice_version: 2,
      channel: 'field_paper',
      consent_seq: seq,
    },
    context: { actor: founder.actor, correlationId: founder.correlationId, isSynthetic: true },
  }),
  recorded_at: rfc3339(new Date()),
});
const deliver = (envelope: Envelope, cdn?: Cdn) =>
  withdrawals(cdn === undefined ? {} : { cdn }).likeness.handle(envelope);
const mirrored = (principal: string) =>
  stage.root.db
    .collection<{ _id: string; decision: string; vault_consent_seq: number }>('likeness_consent')
    .findOne({ _id: principal });

/** A portrait of someone, uploaded and passed through the pipeline: waiting for review. */
async function portrait(principal: string) {
  const { assetId } = await upload(
    await jpeg(gradient(1200, 1100)),
    {
      contentType: 'image/jpeg',
      usage: 'artisan_portrait',
      subjectId: mint('artisan').id,
      depictsPerson: true,
      likenessPrincipalId: principal,
    },
    uploader,
  );
  await pipeline().process();
  return assetId;
}
const approve = (assetId: string) =>
  reviews().decideAsset(other, { assetRef: ref(assetId), decision: 'approve' });
const published = async (key: string) => {
  try {
    await stage.s3.send(new HeadObjectCommand({ Bucket: MEDIA, Key: key }));
    return true;
  } catch {
    return false;
  }
};

describe('the likeness mirror', () => {
  it('keeps the newest decision, and an older one arriving late changes nothing (DM-15 L01, L02)', async () => {
    const principal = newId('principal');
    expect(await deliver(consent('recorded', principal, 2))).toBe('handled');
    expect(await mirrored(principal)).toMatchObject({ decision: 'granted', vault_consent_seq: 2 });
    const late = consent('withdrawn', principal, 1);
    expect(await deliver(late)).toBe('handled');
    expect(await mirrored(principal)).toMatchObject({ decision: 'granted', vault_consent_seq: 2 });
    expect(await deliver(late)).toBe('duplicate');
  });

  it('holds likeness only: the other purposes are not this service’s', async () => {
    const principal = newId('principal');
    expect(await deliver(consent('recorded', principal, 1, 'platform_display'))).toBe('handled');
    expect(await mirrored(principal)).toBeNull();
  });
});

describe('one event delivered twice at once', () => {
  it('is handled once: the other delivery meets its dedup row', async () => {
    for (let round = 0; round < 5; round++) {
      const principal = newId('principal');
      const event = consent('recorded', principal, 1);
      const outcomes = await Promise.all([deliver(event), deliver(event), deliver(event)]);
      expect(outcomes.toSorted()).toEqual(['duplicate', 'duplicate', 'handled']);
      expect(await mirrored(principal)).toMatchObject({
        decision: 'granted',
        vault_consent_seq: 1,
      });
    }
  });
});

describe('two decisions about one person at once', () => {
  it('end on the newest even when the older is written last: its own key refuses it', async () => {
    const principal = newId('principal');
    const [newer, older] = [consent('withdrawn', principal, 2), consent('recorded', principal, 1)];
    // The older one has read the mirror (nothing yet) and waits; the newer one is recorded first.
    let paused: () => void = () => undefined;
    let resume: () => void = () => undefined;
    const reachedRecord = new Promise<void>((done) => (paused = done));
    const mayRecord = new Promise<void>((done) => (resume = done));
    const holding = withdrawals({
      beforeRecord: async (envelope) => {
        if (envelope.event_id !== older.event_id) return;
        paused();
        await mayRecord;
      },
    });
    const late = holding.likeness.handle(older);
    await reachedRecord;
    expect(await deliver(newer)).toBe('handled');
    resume();
    await expect(late).rejects.toThrow();
    expect(await mirrored(principal)).toMatchObject({
      decision: 'withdrawn',
      vault_consent_seq: 2,
    });
    // Delivered again by the relay, it is known to be old, and changes nothing.
    expect(await deliver(older)).toBe('handled');
    expect(await mirrored(principal)).toMatchObject({
      decision: 'withdrawn',
      vault_consent_seq: 2,
    });
  });
});

describe('a person who takes their consent back', () => {
  it('has every approved picture of them withdrawn from view, and kept privately', async () => {
    const [them, someoneElse] = [newId('principal'), newId('principal')];
    for (const principal of [them, someoneElse]) {
      await deliver(consent('recorded', principal, 1));
    }
    const shown = [await portrait(them), await portrait(them)];
    const theirsElsewhere = await portrait(someoneElse);
    const waiting = await portrait(them);
    for (const assetId of [...shown, theirsElsewhere]) await approve(assetId);

    const withdrawal = consent('withdrawn', them, 2);
    expect(await deliver(withdrawal)).toBe('handled');
    expect(await mirrored(them)).toMatchObject({ decision: 'withdrawn', vault_consent_seq: 2 });
    for (const assetId of shown) {
      const asset = await assetOf(assetId);
      expect(asset).toMatchObject({
        state: 'withdrawn',
        withdrawal: {
          reason_code: 'MEDIA.CONSENT_WITHDRAWN',
          withdrawn_by: 'system:media.likeness_consumer',
        },
        likeness_consent: { vault_consent_seq: 1 },
      });
      expect(asset.withdrawal?.cdn_invalidation_id).toMatch(/^stand-in:/);
      expect(asset.cdn_prefix).toBeUndefined();
      expect(asset.published_at).toBeInstanceOf(Date);
      for (const { profile, format, key } of asset.variants ?? []) {
        expect(await published(`pub/${assetId}/${profile}.${format}`)).toBe(false);
        expect(await published(key)).toBe(true); // private, and still there
      }
      expect(await published(`master/${assetId}`)).toBe(true);
      expect((await auditsOf(assetId)).at(-1)).toEqual([
        'system:media.likeness_consumer',
        'withdrawn',
        'media.likeness.apply',
      ]);
    }
    expect((await assetOf(theirsElsewhere)).state).toBe('approved');
    expect(await published(`pub/${theirsElsewhere}/tiny.jpeg`)).toBe(true);
    await expect(approve(waiting)).rejects.toMatchObject({ code: 'MEDIA.LIKENESS_NOT_CONSENTED' });
    expect(await deliver(withdrawal)).toBe('duplicate');

    // Given again, it brings no withdrawn picture back; a new approval pins the new decision.
    await deliver(consent('recorded', them, 3));
    for (const assetId of shown) expect((await assetOf(assetId)).state).toBe('withdrawn');
    await approve(waiting);
    expect(await assetOf(waiting)).toMatchObject({
      state: 'approved',
      likeness_consent: { vault_consent_seq: 3 },
    });
  }, 180_000);

  it('is finished by the next delivery when a run stops half-way', async () => {
    const them = newId('principal');
    await deliver(consent('recorded', them, 1));
    const assetId = await portrait(them);
    await approve(assetId);
    let calls = 0;
    const failing: Cdn = {
      kind: 'stand-in',
      invalidate: () => {
        calls += 1;
        return Promise.reject(new Error('the CDN did not answer'));
      },
    };
    const withdrawal = consent('withdrawn', them, 2);
    await expect(deliver(withdrawal, failing)).rejects.toThrow('the CDN did not answer');
    expect(calls).toBe(1);
    expect((await assetOf(assetId)).state).toBe('approved');
    expect(await mirrored(them)).toMatchObject({ decision: 'granted' });
    expect(await deliver(withdrawal)).toBe('handled');
    expect((await assetOf(assetId)).state).toBe('withdrawn');
    expect(await mirrored(them)).toMatchObject({ decision: 'withdrawn' });
  }, 120_000);
});

describe('staff', () => {
  it('withdraw a replaced or taken-down picture, only when it is published, and only if they may', async () => {
    const { assetId } = await upload(
      await jpeg(gradient(1200, 1100)),
      { contentType: 'image/jpeg' },
      uploader,
    );
    await pipeline().process();
    const assetRef = ref(assetId);
    await expect(
      withdrawals().withdrawAsset(other, { assetRef, reasonCode: 'MEDIA.REPLACED' }),
    ).rejects.toMatchObject({ code: 'MEDIA.NOT_APPROVED' });
    await approve(assetId);
    await expect(
      withdrawals().withdrawAsset(uploader, { assetRef, reasonCode: 'MEDIA.TAKEDOWN' }),
    ).rejects.toThrow(NotPermitted);
    await expect(
      withdrawals().withdrawAsset(other, {
        assetRef,
        reasonCode: 'MEDIA.CONSENT_WITHDRAWN',
      } as never),
    ).rejects.toThrow();
    const view = await withdrawals().withdrawAsset(founder, {
      assetRef,
      reasonCode: 'MEDIA.REPLACED',
    });
    expect(view).toMatchObject({ state: 'withdrawn', preview: { width: 1200 } });
    expect(await assetOf(assetId)).toMatchObject({
      state: 'withdrawn',
      withdrawal: { reason_code: 'MEDIA.REPLACED', withdrawn_by: founder.actor },
    });
    expect(await published(`pub/${assetId}/tiny.jpeg`)).toBe(false);
    expect((await auditsOf(assetId)).at(-1)).toEqual([
      founder.actor,
      'withdrawn',
      'media.withdraw',
    ]);
    await expect(
      withdrawals().withdrawAsset(founder, { assetRef, reasonCode: 'MEDIA.TAKEDOWN' }),
    ).rejects.toMatchObject({ code: 'MEDIA.NOT_APPROVED' });
  }, 120_000);
});
