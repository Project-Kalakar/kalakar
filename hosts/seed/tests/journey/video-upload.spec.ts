/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
// Synthetic video transport only. No decoder, camera, account or live storage.
const id = '019b1000-0000-7000-8000-000000000001';
const actor = 'user_' + '0'.repeat(26);
const future = '2099-01-01T00:00:00.000Z';
const rule = {
  requestedBy: actor,
  approvedBy: 'user_' + '1'.repeat(26),
  effectiveFrom: '2026-12-01T00:00:00.000Z',
  terms: {
    version: 2,
    sessionLifetimeSeconds: 1800,
    maxImageBytes: 1000,
    maxDocumentBytes: 1000,
    gates: {},
    variantProfiles: [{ profile: 'tiny', longEdgePx: 12 }],
    video: {
      minShortEdgePx: 720,
      maxBytes: 8,
      maxDurationMs: 5000,
      detectorVersion: 'video.measurements.v1',
    },
  },
};
for (const width of [390, 1440]) {
  test(`private video at ${String(width)} retries only the failed step and cancels a pending part`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 850 });
    const requests: string[] = [];
    const ids = new Set<string>();
    let opened = 0;
    let put = 0;
    let finishes = 0;
    let synthetic = true;
    const pending = Promise.withResolvers<boolean>();
    const release = Promise.withResolvers<boolean>();
    await page.route('**/synthetic-part/*', async (route) => {
      const request = route.request();
      const part = new URL(request.url()).pathname.split('/').at(-1);
      requests.push('PUT ' + String(part));
      expect(request.method()).toBe('PUT');
      expect(request.headers()['referer']).toBeUndefined();
      expect(request.postDataBuffer()).toEqual(Buffer.from(part === '1' ? [1, 2] : [3]));
      put++;
      if (put === 2) return route.abort();
      if (put === 4) {
        pending.resolve(true);
        await release.promise;
      }
      return route.fulfill({ status: 200 });
    });
    await page.route('**/api/admin/**', (route) => {
      const url = new URL(route.request().url());
      const path = url.pathname;
      if (path === '/api/admin/session')
        return route.fulfill({
          json: {
            userRef: actor,
            isSynthetic: synthetic,
            mayApprove: false,
            sessionExpiresAt: future,
            elevatedUntil: null,
            permissions: ['media.upload'],
          },
        });
      if (path === '/api/admin/overview') return route.fulfill({ json: { at: future, synthetic } });
      if (path === '/api/admin/media/intake/current') return route.fulfill({ json: rule });
      if (path !== '/api/admin/media/video') return route.fulfill({ status: 404 });
      const input = route.request().postDataJSON() as {
        action: string;
        uploadId: string;
        partNumber?: number;
      };
      expect(route.request().headers()['x-kalakar-admin']).toBeDefined();
      requests.push(input.action);
      if (input.action === 'open') {
        opened++;
        expect(input).toMatchObject({
          usage: 'artisan_at_work',
          subjectId: id,
          likenessPrincipalId: id,
          depictsPerson: true,
          bytes: 3,
          contentType: 'video/quicktime',
        });
      }
      ids.add(input.uploadId);
      if (input.action === 'complete' && ++finishes === 1) return route.abort();
      const part = input.partNumber;
      return route.fulfill({
        json: {
          uploadId: input.uploadId,
          assetRef: 'asset_' + '1'.repeat(26),
          ruleVersion: 2,
          expiresAt: future,
          state:
            input.action === 'abort'
              ? 'cancelled'
              : input.action === 'complete'
                ? 'received'
                : 'open',
          part: part
            ? {
                url: url.origin + '/synthetic-part/' + String(part),
                partNumber: part,
                offset: part === 1 ? 0 : 2,
                bytes: part === 1 ? 2 : 1,
              }
            : null,
        },
      });
    });
    const pictures = page.getByRole('button', { name: 'Pictures', exact: true });
    const view = page.getByRole('button', { name: 'Video', exact: true });
    const form = page.getByRole('region', { name: 'Upload a video' });
    await page.goto('/');
    if (width === 390) await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await pictures.click();
    await view.click();
    const choose = async () => {
      await form.getByLabel('What it is').selectOption('artisan_at_work');
      await expect(form.getByRole('checkbox')).toBeDisabled();
      await form.getByLabel('Artisan ID').fill(id);
      await form.getByLabel('Their privacy vault ID').fill(id);
    };
    const send = async (bytes: Buffer) => {
      await form
        .getByLabel('Video', { exact: true })
        .setInputFiles({ name: 'sample.mov', mimeType: 'video/quicktime', buffer: bytes });
      await form.getByRole('button', { name: 'Upload video' }).click();
    };
    await choose();
    await send(Buffer.alloc(9));
    await expect(form.getByRole('alert')).toContainText('size limit');
    expect(requests).toEqual([]);
    await send(Buffer.from([1, 2, 3]));
    await expect(form.getByText('66% transferred')).toBeVisible();
    await expect(form.getByRole('button', { name: 'Retry transfer' })).toBeVisible();
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await view.click();
    await form.getByRole('button', { name: 'Retry transfer' }).click();
    await form.getByRole('button', { name: 'Check receipt' }).click();
    await expect(form).toContainText('Received in private quarantine');
    expect(requests).toEqual([
      'open',
      'part',
      'PUT 1',
      'part',
      'PUT 2',
      'part',
      'PUT 2',
      'complete',
      'complete',
    ]);
    expect(ids.size).toBe(1);
    await choose();
    await send(Buffer.from([1, 2, 3]));
    await expect.poll(() => put).toBe(4);
    await pending.promise;
    await form.getByRole('button', { name: 'Cancel upload' }).click();
    await expect(form).toContainText('Upload cancelled.');
    release.resolve(true);
    expect(opened).toBe(2);
    expect(ids.size).toBe(2);
    expect(requests.slice(-4)).toEqual(['open', 'part', 'PUT 1', 'abort']);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    );
    synthetic = false;
    await page.reload();
    if (width === 390) await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await pictures.click();
    await expect(page.getByText('Rules in force', { exact: false })).toBeVisible();
    await expect(view).toHaveCount(0);
  });
}
