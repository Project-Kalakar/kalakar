import { createServer } from 'node:http';
import { once } from 'node:events';
import { expect, test } from '@playwright/test';

// Only the serial browser suite's loopback API. admin.spec exercises the real
// buyer route and media store. These fixtures isolate responsive states.
const artisan = 'artisan_01MANDDVS5EJSTX9XPC0DDV5QT';
const asset = 'asset_01MANDDVS5EJSTX9XPC0DDV5QT';
const origin = 'http://127.0.0.1:4320';
const maker = {
  artisan,
  name: 'Sample Maker',
  village: null,
  portrait: null,
  story: { paragraphs: [], items: [] },
};
const videos = [{ asset, width: 720, height: 1280, durationMs: 61001, hasAudio: false }];
const verificationRef = 'CQ31REXGRJ15';

for (const width of [390, 1440]) {
  test('maker and verification recordings at ' + String(width), async ({ page }) => {
    let hidden = false;
    const api = createServer((req, res) => {
      const path = req.url?.split('?')[0];
      const json = (value: unknown) =>
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      if (path === '/api/buyer/nav') json({ crafts: [], collections: [], categories: [] });
      else if (path === '/api/buyer/maker')
        json({
          artisan,
          maker: hidden ? null : maker,
          videos,
          crafts: [],
          available: [],
          sold: [],
        });
      else if (path === '/api/buyer/verify')
        json({
          kind: 'found',
          verificationRef,
          card: null,
          craft: null,
          maker,
          makerWithheld: false,
          sizeMm: null,
          weightG: null,
          heldAt: null,
          gi: [],
          timeline: [{ kind: 'wip', occurredAt: '2026-12-01T12:00:00Z', pictures: [], videos }],
        });
      else res.writeHead(404).end();
    });
    api.listen(4317, '127.0.0.1');
    await once(api, 'listening');
    try {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const [url, name] of [
        ['/makers/' + artisan, 'Sample at work'],
        ['/verify/' + verificationRef, 'Work in progress'],
      ] as const) {
        await page.goto(origin + url);
        const section = page.getByRole('region', { name });
        const player = section.locator('video');
        await expect(player).toBeVisible();
        await player.scrollIntoViewIfNeeded();
        await expect(player).toHaveJSProperty('controls', true);
        await expect(player).toHaveJSProperty('autoplay', false);
        await expect(player).toHaveAttribute('preload', 'none');
        await expect(player.locator('source').first()).toHaveAttribute(
          'media',
          '(max-width: 640px)',
        );
        await expect(player.locator('source').last()).toHaveAttribute(
          'src',
          '/api/buyer/videos/' + asset + '/720p',
        );
        await expect(section.getByText('Silent')).toBeVisible();
        await expect(section.getByText('1:02')).toBeVisible();
        const box = await player.boundingBox();
        expect(box).not.toBeNull();
        if (box) {
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
          expect(box.height).toBeLessThanOrEqual(541);
          expect(box.width).toBeGreaterThanOrEqual(280);
          expect(box.width / box.height).toBeCloseTo(720 / 1280, 2);
        }
        await test.info().attach(name + ' ' + String(width), {
          body: await section.screenshot(),
          contentType: 'image/png',
        });
        // The final <source> error need not bubble to the media element.
        await player.locator('source').last().dispatchEvent('error');
        await expect(section.getByText('This video is unavailable.')).toBeVisible();
      }
      hidden = true;
      await page.goto(origin + '/makers/' + artisan);
      await expect(page.getByRole('heading', { name: /no longer shown/i })).toBeVisible();
      await expect(page.locator('video')).toHaveCount(0);
    } finally {
      api.closeAllConnections();
      await new Promise<void>((resolve) =>
        api.close(() => {
          resolve();
        }),
      );
    }
  });
}
