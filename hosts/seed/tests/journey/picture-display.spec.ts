/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
import { greyPng } from '../support/png.js';

test.use({ serviceWorkers: 'block' });

const actor = 'user_' + '0'.repeat(26);
const other = 'user_' + '1'.repeat(26);
const subject = '019b1000-0000-7000-8000-000000000001';
const current = '2026-12-24T00:00:00.000Z';
const future = '2099-01-01T00:00:00.000Z';
const ref = (n: number) => 'asset_' + String(n).padStart(26, '0');
const row = (n: number) => ({
  assetRef: ref(n),
  usage: 'piece_primary',
  subjectId: subject,
  depictsPerson: false,
  uploadedBy: other,
  ruleVersion: 7,
  state: 'awaiting_review',
  receivedAt: current,
  arrivedWithLocation: false,
  gates: [],
  rejection: null,
  review: null,
  publishedAt: null,
  preview: null,
});
const session = (permissions: string[]) => ({
  userRef: actor,
  isSynthetic: true,
  mayApprove: false,
  sessionExpiresAt: future,
  elevatedUntil: null,
  permissions,
});
const rule = {
  requestedBy: actor,
  approvedBy: other,
  effectiveFrom: current,
  terms: {
    version: 7,
    sessionLifetimeSeconds: 1800,
    maxImageBytes: 20971520,
    maxDocumentBytes: 10485760,
    gates: {},
    variantProfiles: [{ profile: 'thumb', longEdgePx: 240 }],
  },
};

test('picture queue protects previews, review choices and private reads at 390 and 1440', async ({
  page,
}, info) => {
  await page.clock.install({ time: new Date(Date.parse(current) - 60000) });
  await page.clock.pauseAt(new Date(current));
  const unexpected: string[] = [];
  const previews: string[] = [];
  const { promise: release, resolve: show } = Promise.withResolvers<boolean>();
  let full = true;
  let refresh = false;
  await page.route('**/sample-image/*', (route) => {
    const path = new URL(route.request().url()).pathname;
    previews.push(path);
    if (route.request().headers()['referer'] !== undefined) unexpected.push('preview referrer');
    if (path.endsWith('/other'))
      return release.then(() =>
        route.fulfill({ contentType: 'image/png', body: greyPng(300, 220) }),
      );
    return path.endsWith('/broken')
      ? route.abort()
      : route.fulfill({ contentType: 'image/png', body: greyPng(300, 220) });
  });
  await page.route('**/api/admin/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const preview = (name: string, expiresAt = future) => ({
      url: url.origin + '/sample-image/' + name,
      expiresAt,
      width: 300,
      height: 220,
    });
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply(
        session(full ? ['media.review', 'media.upload', 'media.withdraw'] : ['media.withdraw']),
      );
    if (path === '/api/admin/overview') return reply({ at: current, synthetic: true });
    if (full && path === '/api/admin/media/intake/current') return reply(rule);
    if (full && path === '/api/admin/media/review/queue')
      return reply([
        { ...row(1), preview: preview('own'), uploadedBy: actor },
        {
          ...row(2),
          preview: preview('other', '2026-12-24T00:05:00.000Z'),
          depictsPerson: true,
          arrivedWithLocation: true,
        },
        { ...row(3), preview: refresh ? preview('renewed') : preview('expired', current) },
        { ...row(4), preview: preview('broken') },
        row(5),
        { ...row(6), preview: preview('closed'), state: 'withdrawn' },
      ]);
    if (full && path === '/api/admin/media/assets/mine')
      return reply([
        {
          ...row(7),
          state: 'rejected',
          rejection: { stage: 'gate', reasonCodes: ['MEDIA.BLURRED'], decidedBy: 'system' },
        },
      ]);
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const card = (n: number) => page.getByRole('listitem').filter({ hasText: ref(n) });
  const approve = (n: number) => card(n).getByRole('button', { name: 'Approve and publish' });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await button('Pictures').click();
  await expect(button('To review')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/v7 · since/)).toBeVisible();
  await expect(card(1)).toContainText('someone else reviews it');
  await expect(approve(1)).toHaveCount(0);
  await expect(approve(2)).toBeDisabled();
  show(true);
  await expect(approve(2)).toBeEnabled();
  await expect(card(2)).toContainText('Likeness consent');
  await expect(card(2)).toContainText(subject);
  await expect(card(2)).toContainText(other);
  await expect(card(2)).toContainText('location data');
  await expect(card(3)).toContainText('Preview expired');
  await expect(card(4)).toContainText('Preview could not load');
  await expect(card(5)).toContainText('No preview');
  for (const n of [3, 4, 5]) await expect(approve(n)).toBeDisabled();
  await expect(approve(6)).toHaveCount(0);
  expect(previews).not.toContain('/sample-image/expired');
  expect(previews).not.toContain('/sample-image/closed');
  await expect(card(6).getByRole('img')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('pictures', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button('Menu')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach('pictures-phone', { body: await page.screenshot(), contentType: 'image/png' });
  await card(2).getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(approve(2)).toHaveCount(0);
  await button('Confirm rejection').click();
  await expect(card(2).getByRole('alert')).toContainText('Choose at least one reason.');
  await card(2).getByLabel('Blurred').check();
  await button('Cancel').click();
  await expect(approve(2)).toBeEnabled();
  await page.clock.fastForward(301000);
  await expect(approve(2)).toBeDisabled();
  await expect(card(2).getByRole('img')).toHaveCount(0);
  refresh = true;
  await button('Refresh pictures').click();
  await expect(approve(3)).toBeEnabled();
  await button('Your uploads').click();
  await expect(card(7)).toContainText('Blurred');
  await expect(page.getByRole('img')).toHaveCount(0);
  await button('Picture rules').click();
  await expect(page.getByText('Propose the next version')).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 900 });
  full = false;
  await page.reload();
  await button('Pictures').click();
  await expect(button('Published')).toHaveAttribute('aria-pressed', 'true');
  await expect(button('Withdraw')).toBeVisible();
  for (const name of ['To review', 'Upload', 'Your uploads', 'Picture rules'])
    await expect(button(name)).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

test('retry checks only the uploaded picture after an interrupted status read', async ({
  page,
}) => {
  await page.clock.install({ time: new Date(current) });
  const calls: string[] = [];
  const unexpected: string[] = [];
  await page.addInitScript(() => {
    localStorage.setItem('kalakar-media-proposal', '{invalid');
  });
  let reads = 0;
  const ticket = {
    assetRef: ref(7),
    uploadId: subject,
    state: 'open',
    ruleVersion: 7,
    expiresAt: future,
  };
  await page.route('**/synthetic-put', (route) => {
    calls.push(route.request().method());
    return route.fulfill({ status: 200 });
  });
  await page.route('**/api/admin/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply(session(['media.upload', 'media.intake.approve']));
    if (path === '/api/admin/overview') return reply({ at: current, synthetic: true });
    if (path === '/api/admin/media/intake/current') return reply(rule);
    calls.push(path.split('/').at(-1) ?? '');
    if (path === '/api/admin/media/uploads/open')
      return reply({
        ...ticket,
        upload: {
          url: url.origin + '/synthetic-put',
          headers: { 'Content-Type': 'image/png', 'If-None-Match': '*' },
        },
      });
    if (path === '/api/admin/media/uploads/confirm') return reply({ ...ticket, state: 'received' });
    if (path === '/api/admin/media/assets/view') {
      reads++;
      if (reads === 1) return route.abort();
      return reply(row(7));
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Pictures', exact: true }).click();
  const views = page.getByRole('group', { name: 'Picture views' });
  await views.getByRole('button', { name: 'Picture rules' }).click();
  await expect(page.getByText('Propose the next version')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Publish approved version' })).toHaveCount(0);
  await views.getByRole('button', { name: 'Upload', exact: true }).click();
  const form = page.getByRole('region', { name: 'Upload a picture' });
  await form.getByLabel('What it is').selectOption('artisan_portrait');
  await expect(form.getByRole('checkbox')).toBeChecked();
  await expect(form.getByRole('checkbox')).toBeDisabled();
  await expect(form.getByLabel('Their privacy vault ID')).toHaveJSProperty('required', true);
  await form.getByLabel('What it is').selectOption('piece_primary');
  await form.getByLabel('Piece ID').fill(subject);
  await form
    .getByLabel('Picture', { exact: true })
    .setInputFiles({ name: 'sample.png', mimeType: 'image/png', buffer: greyPng(40, 40) });
  await form.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(form).toContainText('Received, being checked');
  await page.clock.fastForward(3500);
  await expect(form.getByRole('alert')).toContainText('Could not check the picture');
  await form.getByRole('button', { name: 'Check again' }).click();
  await page.clock.fastForward(3500);
  await expect(form).toContainText('Waiting for review');
  await views.getByRole('button', { name: 'Picture rules' }).click();
  await views.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(form).toContainText('Waiting for review');
  await expect(form.getByLabel('Piece ID')).toHaveValue(subject);
  await expect(form.getByRole('alert')).toHaveCount(0);
  expect(calls).toEqual(['open', 'PUT', 'confirm', 'view', 'view']);
  expect(unexpected).toEqual([]);
});
