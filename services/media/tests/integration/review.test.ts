import { HeadObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { toDisplayId, type Id } from '@kalakar/ids';
import { NotPermitted } from '@kalakar/permissions';
import { mint } from '@kalakar/testing';
import sharp from 'sharp';
import { mediaPage } from '../../src/application/page.js';
import type { Library } from '../../src/infrastructure/library.js';
import { gradient, jpeg } from '../support/pictures.js';
import { MEDIA, mediaStage } from '../support/stage.js';

// DM-15 §08 and §09: a second person decides, and approval publishes. Every person is invented.
const stage = mediaStage();
const { founder, other, person, realPerson, upload, pipeline, reviews, assetOf, auditsOf } = stage;
const uploader = person('media.upload'); // may upload and follow their own, and nothing else
const bystander = person('media.upload');

beforeAll(() => stage.start(), 240_000);
afterAll(() => stage.stop());

/** The asset_ reference of an asset, as the console sees it. */
const ref = (assetId: string) => toDisplayId('asset', assetId as Id<'asset'>);
/** A piece photograph that passes its gate, uploaded by someone, waiting for review. */
async function waiting(
  by = uploader,
  over: Parameters<typeof upload>[1] = { contentType: 'image/jpeg' },
) {
  const { assetId } = await upload(await jpeg(gradient(1200, 1100)), over, by);
  await pipeline().process();
  expect((await assetOf(assetId)).state).toBe('awaiting_review');
  return { assetId, assetRef: ref(assetId) };
}
const published = async (key: string) => {
  try {
    await stage.s3.send(new HeadObjectCommand({ Bucket: MEDIA, Key: key }));
    return true;
  } catch {
    return false;
  }
};

describe('the review queue', () => {
  it('counts waiting pictures separately from my uploads without issuing preview links', async () => {
    const reader = reviews();
    await expect(reader.reviewCounts(uploader)).rejects.toThrow(NotPermitted);
    const baseline = await reader.reviewCounts(founder);
    const mine = await waiting(founder);
    await waiting();
    expect(await reader.reviewCounts(founder)).toEqual({
      waiting: baseline.waiting + 2,
      own: baseline.own + 1,
    });
    expect(await reader.reviewCounts(realPerson('media.review'))).toEqual({ waiting: 0, own: 0 });
    await reader.decideAsset(other, { assetRef: mine.assetRef, decision: 'approve' });
    expect(await reader.reviewCounts(founder)).toEqual({
      waiting: baseline.waiting + 1,
      own: baseline.own,
    });
  }, 90000);

  it('holds what waits, oldest first, each with a short-lived link to see it by', async () => {
    const first = await waiting();
    const second = await waiting();
    const queue = await reviews().reviewQueue(founder);
    const refs = queue.map(({ assetRef }) => assetRef);
    expect(refs.indexOf(first.assetRef)).toBeLessThan(refs.indexOf(second.assetRef));
    const item = queue.find(({ assetRef }) => assetRef === first.assetRef);
    expect(item).toMatchObject({
      usage: 'piece_primary',
      state: 'awaiting_review',
      uploadedBy: uploader.actor,
      ruleVersion: await stage.latest(),
      arrivedWithLocation: false,
      gates: expect.arrayContaining([
        { gate: 'resolution', outcome: 'passed', measured: 1100, threshold: 1080 },
        { gate: 'blur', outcome: 'not_configured', measured: null, threshold: null },
      ]),
      rejection: null,
      review: null,
      publishedAt: null,
      preview: { width: 1200, height: 1100 },
    });
    const shown = await fetch(item?.preview?.url ?? '');
    expect(shown.status).toBe(200);
    const { format, width } = await sharp(Buffer.from(await shown.arrayBuffer())).metadata();
    expect([format, width]).toEqual(['jpeg', 1200]);
    expect(new Date(item?.preview?.expiresAt ?? 0).getTime() - Date.now()).toBeLessThanOrEqual(
      600_000,
    );
  }, 90_000);

  it('is shown only to those who may review', async () => {
    await expect(reviews().reviewQueue(uploader)).rejects.toThrow(NotPermitted);
  });
});

describe('approval', () => {
  it('is by a second person, and publishes every variant under pub/', async () => {
    const { assetId, assetRef } = await waiting();
    await expect(
      reviews().decideAsset(founder, { assetRef, decision: 'approve', audioReviewed: true }),
    ).rejects.toThrow('MEDIA.REVIEW_MISMATCH');
    await expect(
      reviews().decideAsset(founder, {
        assetRef,
        decision: 'reject',
        reasonCodes: ['MEDIA.AUDIBLE_NAME'],
      }),
    ).rejects.toThrow('MEDIA.REVIEW_MISMATCH');
    const view = await reviews().decideAsset(founder, { assetRef, decision: 'approve' });
    expect(view).toMatchObject({ state: 'approved', review: { decidedBy: founder.actor } });
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({
      state: 'approved',
      review: { decided_by: founder.actor },
      cdn_prefix: `pub/${assetId}/`,
    });
    expect(asset.published_at).toBeInstanceOf(Date);
    for (const { profile, format, key } of asset.variants ?? []) {
      const copy = await stage.stored.get(`pub/${assetId}/${profile}.${format}`);
      expect(copy?.equals((await stage.stored.get(key)) ?? Buffer.alloc(0))).toBe(true);
    }
    expect((await auditsOf(assetId)).at(-1)).toEqual([founder.actor, 'approved', 'media.review']);
  }, 90_000);

  it('is never by the person who uploaded it, and nothing is published', async () => {
    const { assetId, assetRef } = await waiting(founder);
    for (const decision of [
      { assetRef, decision: 'approve' as const },
      { assetRef, decision: 'reject' as const, reasonCodes: ['MEDIA.WRONG_SUBJECT' as const] },
    ]) {
      await expect(reviews().decideAsset(founder, decision)).rejects.toMatchObject({
        code: 'MEDIA.REVIEWER_IS_UPLOADER',
      });
    }
    expect((await assetOf(assetId)).state).toBe('awaiting_review');
    expect(await published(`pub/${assetId}/tiny.jpeg`)).toBe(false);
  }, 90_000);

  it('is refused for a picture of a person until their likeness consent is on record (DM-15 §09)', async () => {
    const principal = mint('artisan').id;
    const { assetId, assetRef } = await waiting(uploader, {
      contentType: 'image/jpeg',
      usage: 'artisan_portrait',
      subjectId: mint('artisan').id,
      depictsPerson: true,
      likenessPrincipalId: principal,
    });
    const consents = stage.root.db.collection<{
      _id: string;
      decision: 'granted' | 'withdrawn';
      vault_consent_seq: number;
      notice_version: number;
      source_event_id: string;
      updated_at: Date;
    }>('likeness_consent');
    const decide = () => reviews().decideAsset(founder, { assetRef, decision: 'approve' });
    await expect(decide()).rejects.toMatchObject({ code: 'MEDIA.LIKENESS_NOT_CONSENTED' });
    const mirrored = {
      _id: principal,
      vault_consent_seq: 3,
      notice_version: 2,
      source_event_id: mint('asset').id,
      updated_at: new Date(),
    };
    await consents.insertOne({ ...mirrored, decision: 'withdrawn' });
    await expect(decide()).rejects.toMatchObject({ code: 'MEDIA.LIKENESS_NOT_CONSENTED' });
    expect(await published(`pub/${assetId}/tiny.jpeg`)).toBe(false);
    await consents.replaceOne({ _id: principal }, { ...mirrored, decision: 'granted' });
    await decide();
    const asset = await assetOf(assetId);
    expect(asset).toMatchObject({
      state: 'approved',
      likeness_consent: { vault_consent_seq: 3, notice_version: 2 },
    });
    expect(asset.likeness_consent?.checked_at).toBeInstanceOf(Date);
  }, 90_000);

  it('of two people at once, is one decision: the other is told, and leaves nothing behind', async () => {
    const { assetId, assetRef } = await waiting();
    // The approval reaches storage, then waits while the other reviewer rejects.
    let rejected: Promise<unknown> | undefined;
    const slow: Library = {
      ...stage.stored,
      publish: async (from, to) => {
        rejected ??= reviews().decideAsset(other, {
          assetRef,
          decision: 'reject',
          reasonCodes: ['MEDIA.LOCATION_VISIBLE'],
        });
        await rejected;
        await stage.stored.publish(from, to);
      },
    };
    await expect(
      reviews({ library: slow }).decideAsset(founder, { assetRef, decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'MEDIA.ASSET_CHANGED' });
    expect(await assetOf(assetId)).toMatchObject({
      state: 'rejected',
      rejection: {
        stage: 'review',
        reason_codes: ['MEDIA.LOCATION_VISIBLE'],
        decided_by: other.actor,
      },
    });
    for (const { profile, format } of (await assetOf(assetId)).variants ?? []) {
      expect(await published(`pub/${assetId}/${profile}.${format}`)).toBe(false);
    }
  }, 90_000);
});

describe('rejection by a reviewer', () => {
  it('names its reasons, once each, from the review and gate codes, and publishes nothing', async () => {
    const { assetId, assetRef } = await waiting();
    const view = await reviews().decideAsset(other, {
      assetRef,
      decision: 'reject',
      reasonCodes: ['MEDIA.LOCATION_VISIBLE', 'MEDIA.BLURRED', 'MEDIA.LOCATION_VISIBLE'],
    });
    expect(view).toMatchObject({
      state: 'rejected',
      rejection: {
        stage: 'review',
        reasonCodes: ['MEDIA.LOCATION_VISIBLE', 'MEDIA.BLURRED'],
        decidedBy: other.actor,
      },
      preview: null,
    });
    expect(await published(`pub/${assetId}/tiny.jpeg`)).toBe(false);
    expect((await auditsOf(assetId)).at(-1)).toEqual([other.actor, 'rejected', 'media.review']);
    for (const reasonCodes of [[], ['MEDIA.FAILED'], ['MEDIA.SESSION_EXPIRED']]) {
      await expect(
        reviews().decideAsset(other, { assetRef, decision: 'reject', reasonCodes } as never),
      ).rejects.toThrow();
    }
  }, 90_000);

  it('is not possible twice, nor for what never waited for review', async () => {
    const decided = await waiting();
    await reviews().decideAsset(other, { assetRef: decided.assetRef, decision: 'approve' });
    const filed = await upload(await jpeg(gradient(300, 200)), {
      contentType: 'image/jpeg',
      usage: 'condition_note',
    });
    const gated = await upload(await jpeg(gradient(900, 600)), { contentType: 'image/jpeg' });
    await pipeline().process();
    for (const assetRef of [decided.assetRef, ref(filed.assetId), ref(gated.assetId)]) {
      await expect(
        reviews().decideAsset(other, { assetRef, decision: 'approve' }),
      ).rejects.toMatchObject({ code: 'MEDIA.NOT_AWAITING_REVIEW' });
    }
    await expect(
      reviews().decideAsset(other, { assetRef: ref(mint('asset').id), decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'MEDIA.UNKNOWN_ASSET' });
  }, 90_000);
});

describe('test accounts and real people', () => {
  it("never see each other's pictures, nor decide on them", async () => {
    const { assetRef } = await waiting();
    const reviewer = realPerson('media.review');
    expect((await reviews().reviewQueue(reviewer)).map((item) => item.assetRef)).not.toContain(
      assetRef,
    );
    await expect(reviews().viewAsset(reviewer, assetRef)).rejects.toMatchObject({
      code: 'MEDIA.UNKNOWN_ASSET',
    });
    await expect(
      reviews().decideAsset(reviewer, { assetRef, decision: 'approve' }),
    ).rejects.toMatchObject({ code: 'MEDIA.UNKNOWN_ASSET' });
  }, 90_000);
});

describe('the console', () => {
  it('shows the rule in force to anyone who works with pictures, and to nobody else', async () => {
    const shown = await stage.rules().currentIntakeRule(uploader);
    expect(shown).toMatchObject({
      terms: {
        version: await stage.latest(),
        sessionLifetimeSeconds: 1800,
        maxImageBytes: 20971520,
      },
      requestedBy: founder.actor,
      approvedBy: other.actor,
    });
    expect(shown?.terms.gates).toEqual({
      resolution: { threshold: 1080, detectorVersion: 'resolution.short_edge.v1' },
    });
    expect(shown?.terms.variantProfiles).toContainEqual({ profile: 'tiny', longEdgePx: 96 });
    await expect(stage.rules().currentIntakeRule(person('account.self.manage'))).rejects.toThrow(
      NotPermitted,
    );
    // A test account's rule never governs a real person's upload.
    await expect(stage.rules().currentIntakeRule(realPerson('media.upload'))).resolves.toBeNull();
  });

  it("lists a person's own pictures, newest first, and nobody else's", async () => {
    const mine = person('media.upload');
    const { assetId: first } = await upload(
      await jpeg(gradient(300, 200)),
      { contentType: 'image/jpeg', usage: 'qc_finding' },
      mine,
    );
    const { assetId: second } = await upload(
      await jpeg(gradient(300, 200)),
      { contentType: 'image/jpeg', usage: 'qc_finding' },
      mine,
    );
    await pipeline().process();
    expect(
      (await reviews().myUploads(mine)).map(({ assetRef, state }) => [assetRef, state]),
    ).toEqual([
      [ref(second), 'filed'],
      [ref(first), 'filed'],
    ]);
    expect((await reviews().myUploads(bystander)).map(({ assetRef }) => assetRef)).not.toContain(
      ref(first),
    );
    await expect(reviews().myUploads(person('media.review'))).rejects.toThrow(NotPermitted);
  }, 90_000);
});

describe('one asset', () => {
  it('is shown to a reviewer, and to the person who uploaded it, and to nobody else', async () => {
    const { assetRef } = await waiting();
    await expect(reviews().viewAsset(founder, assetRef)).resolves.toMatchObject({ assetRef });
    await expect(reviews().viewAsset(uploader, assetRef)).resolves.toMatchObject({
      assetRef,
      state: 'awaiting_review',
    });
    await expect(reviews().viewAsset(bystander, assetRef)).rejects.toMatchObject({
      code: 'MEDIA.UNKNOWN_ASSET',
    });
    for (const nonsense of ['asset_123', 'piece_' + assetRef.slice(6), '']) {
      await expect(reviews().viewAsset(founder, nonsense)).rejects.toMatchObject({
        code: 'MEDIA.UNKNOWN_ASSET',
      });
    }
  }, 90_000);
});

describe('what the buyer site reads (1.52, decision 0040)', () => {
  it('names an approved picture by its public copies only, serves those, and forgets it once withdrawn', async () => {
    const { assetId, assetRef } = await waiting();
    const shop = mediaPage(stage.mongo.db, stage.stored);
    const subjectId = (await assetOf(assetId)).subject_id;
    const query = { subjectIds: [subjectId], usages: ['piece_primary' as const] };
    const view = { includeSynthetic: true };
    // Waiting for review: not public yet.
    expect(await shop.pictures(query, view)).toEqual([]);
    await reviews().decideAsset(founder, { assetRef, decision: 'approve' });
    const asset = await assetOf(assetId);
    const [shown] = await shop.pictures(query, view);
    expect(shown).toEqual({
      asset: assetRef,
      usage: 'piece_primary',
      subjectId,
      variants: (asset.variants ?? []).map(({ profile, format, width_px, height_px }) => ({
        profile,
        format,
        width: width_px,
        height: height_px,
      })),
      publishedAt: asset.published_at,
      isSynthetic: true,
    });
    const [variant] = asset.variants ?? [];
    if (variant === undefined) throw new Error('Expected a variant');
    const served = await shop.picture(assetRef, variant.profile);
    expect(served?.contentType).toBe(`image/${variant.format}`);
    expect(
      Buffer.from(served?.bytes ?? []).equals(
        (await stage.stored.get(`pub/${assetId}/${variant.profile}.${variant.format}`)) ??
          Buffer.alloc(1),
      ),
    ).toBe(true);
    expect(await shop.picture(assetRef, 'no_such_profile')).toBeNull();
    expect(await shop.picture(assetRef, '../master')).toBeNull();
    expect(await shop.pictures({ ...query, usages: ['artisan_portrait'] }, view)).toEqual([]);
    expect(await shop.pictures(query, { includeSynthetic: false })).toEqual([]);
    await stage.withdrawals().withdrawAsset(founder, { assetRef, reasonCode: 'MEDIA.REPLACED' });
    expect(await shop.pictures(query, view)).toEqual([]);
    expect(await shop.picture(assetRef, variant.profile)).toBeNull();
  }, 90_000);
});
