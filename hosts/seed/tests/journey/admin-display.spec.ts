/// <reference lib="dom" />
import { expect, test, type Page, type TestInfo } from '@playwright/test';

// Only synthetic browser responses. Never submit a staff form or use an existing session.
test.use({ serviceWorkers: 'block' });

async function capture(page: Page, info: TestInfo, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach(name, { body: await page.screenshot(), contentType: 'image/png' });
}

for (const width of [390, 1440]) {
  test('admin access and display at ' + String(width), async ({ page }, info) => {
    const phone = width === 390;
    await page.setViewportSize({ width, height: phone ? 844 : 900 });
    let signedIn = false;
    let verified = false;
    const unexpected: string[] = [];
    await page.route('**/api/admin/**', async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/api/admin/session' && signedIn) {
        await route.fulfill({
          json: {
            userRef: 'user_' + '0'.repeat(26),
            isSynthetic: true,
            elevatedUntil: verified ? '2099-01-01T08:31:00.000Z' : null,
            sessionExpiresAt: '2099-01-01T09:40:00.000Z',
            permissions: ['piece.view'],
            mayApprove: false,
          },
        });
        return;
      }
      if (signedIn || !['/api/admin/session', '/api/admin/auth/refresh'].includes(path))
        unexpected.push(path);
      await route.fulfill({ status: 401, json: { status: 401, title: 'Sign in' } });
    });
    await page.goto('/');
    const title = page.getByRole('heading', { name: 'Staff sign-in' });
    await expect(title).toBeVisible();
    await expect(title).toHaveCSS('font-family', /Bodoni Moda/);
    await expect(page.getByRole('complementary')).toHaveCount(phone ? 0 : 1);
    await expect(page.getByLabel('Authenticator code')).toHaveCSS(
      'height',
      phone ? '44px' : '38px',
    );
    await expect(page.getByLabel('Authenticator code')).toHaveCSS('font-family', /DM Mono/);
    await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toHaveCSS(
      'background-color',
      'rgb(30, 23, 21)',
    );
    await capture(page, info, 'sign-in');
    await page.getByRole('button', { name: 'Activate a first administrator account' }).click();
    await expect(page.getByLabel('One-time password')).toBeVisible();
    await page.getByRole('button', { name: 'Back to sign-in' }).click();
    await expect(title).toBeVisible();
    signedIn = true;
    await page.reload();
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    const display = page.getByRole('button', { name: 'Display', exact: true });
    const nav = page.getByRole('navigation', { name: 'Admin sections' });
    await expect(page.getByText('Synthetic session')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Admin console' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    if (phone) {
      await expect(nav).toHaveCount(0);
      await menu.click();
    }
    await expect(nav).toBeVisible();
    await expect(nav.getByRole('button', { name: 'Pieces', exact: true })).toBeVisible();
    for (const name of ['Monitoring', 'Staff and roles', 'Approvals', 'Payouts', 'Rights requests'])
      await expect(nav.getByRole('button', { name })).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await capture(page, info, 'navigation');
    if (!phone) await display.click();
    await page.getByRole('button', { name: 'Dark', exact: true }).click();
    await page.getByRole('button', { name: 'Compact', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    await expect(nav.getByRole('button', { name: 'Overview' })).toHaveCSS(
      'min-height',
      phone ? '44px' : '28px',
    );
    await capture(page, info, 'dark-compact');
    await page.keyboard.press('Escape');
    if (phone) {
      await expect(nav).toHaveCount(0);
      await expect(menu).toBeFocused();
      await menu.click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await page.setViewportSize({ width: 960, height: 844 });
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expect(nav).toBeVisible();
      // Returning to the phone layout must not reopen the previous drawer, even
      // briefly. A transient modal steals focus before an eventual DOM assertion.
      const reopened = await page.evaluateHandle(() => {
        const opened = { count: 0 };
        document.addEventListener('focusin', (event) => {
          if (event.target instanceof Element && event.target.closest('dialog.drawer')) {
            opened.count += 1;
          }
        });
        return opened;
      });
      await page.setViewportSize({ width: 959, height: 844 });
      await expect(menu).toBeVisible();
      await expect(nav).toHaveCount(0);
      expect(await reopened.evaluate((state) => state.count)).toBe(0);
      await reopened.dispose();
      await page.setViewportSize({ width: 390, height: 844 });
    } else {
      await expect(display).toHaveAttribute('aria-expanded', 'false');
      await expect(display).toBeFocused();
      await display.click();
      await page.locator('h1').click();
      await expect(display).toHaveAttribute('aria-expanded', 'false');
    }
    await page.reload();
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(22, 18, 17)');
    await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
    const verify = page.getByRole('button', {
      name: phone ? 'Verify' : 'Verify identity',
      exact: true,
    });
    await verify.click();
    const dialog = page.getByRole('dialog', { name: 'Verify identity' });
    await expect(dialog.getByLabel('Authenticator code')).toBeFocused();
    await capture(page, info, 'step-up');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(verify).toBeFocused();
    verified = true;
    await page.reload();
    await expect(page.getByText(/until 14:01/i)).toBeVisible();
    await expect(verify).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        Object.fromEntries(
          Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)]),
        ),
      ),
    ).toEqual({
      'kalakar.admin.theme': 'dark',
      'kalakar.admin.density': 'compact',
    });
    expect(unexpected).toEqual([]);
  });
}

test('overview distinguishes missing reports and zero, filters desks and opens only a queue', async ({
  page,
}, info) => {
  const at = '2026-12-24T00:00:00.000Z';
  let version = 0;
  const calls: string[] = [];
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    calls.push(path);
    if (path === '/api/admin/session')
      return route.fulfill({
        json: {
          userRef: 'user_' + '0'.repeat(26),
          isSynthetic: true,
          elevatedUntil: null,
          sessionExpiresAt: at,
          permissions: ['media.review', 'order.view', 'payout.view'],
          mayApprove: true,
        },
      });
    if (path === '/api/admin/overview')
      return route.fulfill({
        json: {
          at,
          synthetic: version !== 2,
          approvals: { waiting: 7, ready: 1 },
          media: version === 0 ? null : { waiting: 5, own: 3 },
          payouts: { due: 4, overdue: 2 },
          returns: 0,
        },
      });
    if (path === '/api/admin/returns/list') return route.fulfill({ json: [] });
    return route.fulfill({ status: 403, json: { status: 403, title: 'Unexpected request' } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const tile = (name: string) => page.getByRole('button', { name: new RegExp(name) });
  const refresh = tile('Refresh counts');
  await expect(tile('Waiting for your decision')).toContainText('7');
  await expect(tile('Waiting for your decision')).toContainText(
    'Your requests ready to complete · 1',
  );
  await expect(tile('Pictures to review')).toContainText('Unavailable');
  await expect(tile('Payouts due within 48 hours')).toContainText('Includes 2 overdue');
  await expect(tile('Payouts due within 48 hours').locator('strong')).toHaveText('4');
  await expect(tile('Returns to decide').locator('strong')).toHaveText('0');
  await expect(page.getByText('You’re working with sample data.', { exact: false })).toBeVisible();
  await expect(page.getByText(/Updated .*05:30 IST/)).toBeVisible();
  await capture(page, info, 'overview');
  version = 1;
  await refresh.click();
  await expect(tile('Pictures to review').locator('strong')).toHaveText('5');
  await expect(tile('Pictures to review')).toContainText('another reviewer · 3');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Menu', exact: true })).toBeVisible();
  await capture(page, info, 'overview-phone');
  version = 2;
  await refresh.click();
  await expect(page.getByRole('alert')).toContainText('Session changed');
  await expect(tile('Payouts due within 48 hours')).toHaveCount(0);
  version = 1;
  await refresh.click();
  await tile('Returns to decide').click();
  await expect(page.getByRole('heading', { name: 'Returns to decide', exact: true })).toBeVisible();
  await expect.poll(() => calls.at(-1)).toBe('/api/admin/returns/list');
  expect(calls).toEqual([
    '/api/admin/session',
    ...Array<string>(4).fill('/api/admin/overview'),
    '/api/admin/returns/list',
  ]);
});
