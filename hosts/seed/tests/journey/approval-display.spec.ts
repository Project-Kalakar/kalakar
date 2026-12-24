/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

// Simulated responses only. No staff accounts and no approval, rejection or grant is submitted.
test.use({ serviceWorkers: 'block' });

test('approval cards enforce identity, time, reasons and grant visibility at both widths', async ({
  page,
}, info) => {
  const userRef = 'user_' + '0'.repeat(26);
  const other = 'user_' + '1'.repeat(26);
  const candidate = 'user_' + '2'.repeat(26);
  const active = '2099-01-01T00:00:00.000Z';
  const old = '2000-01-01T00:00:00.000Z';
  const detail = 'Synthetic reviewer';
  let reads = 0;
  const unexpected: string[] = [];
  const request = (number: number) => ({
    requestId: '019b1000-0000-7000-8000-00000000000' + String(number),
    permission: 'system.super_admin.grant',
    subjectRef: candidate,
    justification: 'Synthetic request ' + String(number),
    requestedBy: other,
    requestedAt: old,
    expiresAt: active,
  });
  let full = true;
  let stale = false;
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/admin/session')
      return route.fulfill({
        json: {
          userRef,
          isSynthetic: true,
          sessionExpiresAt: active,
          elevatedUntil: null,
          mayApprove: true,
          permissions: full
            ? [
                'privacy.token.detokenize',
                'system.role.view',
                'system.role.assign',
                'system.super_admin.grant',
              ]
            : ['system.role.assign', 'system.role.view'],
        },
      });
    if (path === '/api/admin/overview')
      return route.fulfill({
        json: { at: old, synthetic: true, approvals: { waiting: 3, ready: 1 } },
      });
    if (path === '/api/admin/approvals/inbox')
      return route.fulfill({
        json: [
          { ...request(1), expiresAt: stale ? old : active },
          { ...request(2), requestedBy: userRef },
          { ...request(3), expiresAt: old },
        ],
      });
    if (path === '/api/admin/approvals/mine')
      return route.fulfill({
        json: [
          { ...request(4), requestedBy: userRef, state: 'approved' },
          { ...request(5), requestedBy: userRef, state: 'approved', expiresAt: old },
          { ...request(6), requestedBy: userRef, state: 'used' },
          {
            ...request(7),
            requestedBy: userRef,
            state: 'approved',
            permission: 'media.rules.change',
          },
          { ...request(8), requestedBy: other, state: 'approved' },
        ],
      });
    if (path === '/api/admin/staff/name') {
      reads++;
      return route.fulfill({ json: { fullName: reads === 1 ? detail : null } });
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const open = page.getByRole('button', { name: 'Approvals', exact: true });
  await open.click();
  const tab = (name: string) => page.getByRole('tab', { name: new RegExp(name) });
  const card = (n: number) =>
    page.getByRole('listitem').filter({ hasText: 'Synthetic request ' + String(n) });
  const name = card(1).getByRole('button', { name: 'Show name' }).first();
  await expect(tab('Waiting for your decision')).toContainText('3');
  await expect(card(1).getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
  await expect(card(1).getByRole('button', { name: 'Show name' })).toHaveCount(2);
  await expect(card(2).getByRole('button', { name: 'Show name' })).toHaveCount(1);
  await expect(card(2)).toContainText('you can’t decide');
  await expect(card(3)).toContainText('Expired');
  await expect(card(3).locator('time')).toHaveClass(/text-refusal/);
  await expect(card(1).locator('time')).toHaveClass(/text-muted/);
  await expect(card(1)).toContainText(request(1).requestId);
  await expect(card(1)).toContainText(candidate);
  await expect(card(1)).toContainText(other);
  for (const n of [2, 3])
    await expect(card(n).getByRole('button', { name: /^(Approve|Reject)$/ })).toHaveCount(0);
  const reason = card(1).getByLabel('Reason code');
  await expect(reason).toHaveCount(0);
  await card(1).getByRole('button', { name: 'Reject', exact: true }).click();
  await expect(card(1).getByRole('button', { name: 'Approve', exact: true })).toHaveCount(0);
  await expect(card(1).getByRole('button', { name: 'Confirm rejection' })).toBeVisible();
  await expect(card(1).locator('input[name=decision]')).toHaveValue('rejected');
  await expect(card(1).locator('input[name=requestId]')).toHaveValue(request(1).requestId);
  await expect(reason).toHaveJSProperty('required', true);
  expect(await reason.evaluate((node: HTMLInputElement) => node.checkValidity())).toBe(false);
  await reason.fill('invalid');
  expect(await reason.evaluate((node: HTMLInputElement) => node.checkValidity())).toBe(false);
  await reason.fill('TEST.SAMPLE');
  expect(await reason.evaluate((node: HTMLInputElement) => node.checkValidity())).toBe(true);
  await card(1).getByRole('button', { name: 'Cancel' }).click();
  await expect(reason).toHaveCount(0);
  await expect(card(1).getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
  await expect(card(1).locator('input[name=decision]')).toHaveValue('approved');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('approvals', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach('approvals-phone', { body: await page.screenshot(), contentType: 'image/png' });
  expect(reads).toBe(0);
  await name.click();
  await expect(card(1).getByText(detail)).toBeVisible();
  await expect(card(1)).toContainText('IST · recorded');
  await card(1).getByRole('button', { name: 'Hide' }).click();
  await expect(page.getByText(detail)).toHaveCount(0);
  await expect(card(1).getByRole('button', { name: 'Show name' })).toHaveCount(2);
  await name.click();
  await expect(card(1).getByText('Erased')).toBeVisible();
  expect(reads).toBe(2);
  stale = true;
  await page.getByRole('button', { name: 'Refresh queue' }).click();
  await expect(card(1)).toContainText('Expired');
  await expect(card(1).getByRole('button', { name: /^(Approve|Reject)$/ })).toHaveCount(0);
  await tab('Waiting').focus();
  await page.keyboard.press('ArrowRight');
  await expect(tab('Your requests')).toBeFocused();
  await expect(tab('Your requests')).toHaveAttribute('aria-selected', 'true');
  await expect(card(5)).toContainText('State · expired');
  await expect(card(6)).toContainText('State · used');
  await expect(page.getByRole('button', { name: 'Grant approved role' })).toHaveCount(1);
  await expect(card(4).getByRole('button', { name: 'Grant approved role' })).toBeEnabled();
  await expect(card(4).locator('input[name=userRef]')).toHaveValue(candidate);
  await expect(card(4).locator('input[name=requestId]')).toHaveValue(request(4).requestId);
  await page.keyboard.press('End');
  await expect(page.getByLabel('Staff account ID')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(tab('Waiting')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tab('Ask for approval')).toHaveAttribute('aria-selected', 'true');
  full = false;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await open.click();
  await expect(card(1)).toBeVisible();
  await expect(tab('Ask for approval')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show name' })).toHaveCount(0);
  await tab('Your requests').click();
  await expect(card(4)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Grant approved role' })).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
