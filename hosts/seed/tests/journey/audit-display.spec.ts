/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });

test('read-only audit filters apply to loaded pages by occurrence in India', async ({
  page,
}, info) => {
  const cursor = '019b1000-0000-7000-8000-000000000001';
  const actor = 'user_' + '0'.repeat(26);
  const approver = 'user_' + '1'.repeat(26);
  const request = 'req_' + '2'.repeat(26);
  const behalf = 'user_' + '3'.repeat(26);
  const line = {
    auditRef: 'audit_one',
    service: 'identity',
    action: 'role.granted',
    actor,
    approvedBy: approver,
    onBehalfOf: behalf,
    entityType: 'user_account',
    entityId: behalf,
    permissionUsed: 'system.super_admin.grant',
    elevation: 'dual_control',
    grantedVia: 'role',
    changeKind: 'update',
    roleId: null,
    sessionId: null,
    elevationId: null,
    correlationId: request,
    causationId: null,
    isSynthetic: true,
    before: { role: 'ADMIN', removed: 'was present' },
    after: { role: 'SUPER_ADMIN', added: 'now present' },
    occurredAt: '2026-12-23T18:30:00.000Z',
    recordedAt: '2026-12-25T18:30:00.000Z',
  };
  const older = {
    ...line,
    auditRef: 'audit_two',
    action: 'role.revoked',
    before: null,
    after: null,
    approvedBy: null,
    onBehalfOf: null,
    elevation: 'step_up',
    occurredAt: '2026-12-23T18:29:59.999Z',
  };
  const calls: unknown[] = [];
  const unexpected: string[] = [];
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/admin/session')
      return route.fulfill({
        json: {
          userRef: actor,
          permissions: ['system.audit.view'],
          mayApprove: false,
          isSynthetic: true,
          sessionExpiresAt: '2099-01-01T00:00:00.000Z',
          elevatedUntil: null,
        },
      });
    if (path === '/api/admin/overview')
      return route.fulfill({ json: { at: line.recordedAt, synthetic: true } });
    if (path === '/api/admin/audit/search') {
      calls.push(route.request().postDataJSON());
      if (calls.length === 2)
        return route.fulfill({ status: 503, json: { title: 'Synthetic failure', status: 503 } });
      return route.fulfill({
        json:
          calls.length === 1
            ? { lines: [line], next: cursor }
            : calls.length === 3
              ? { lines: [older], next: null }
              : { lines: [], next: null },
      });
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const field = (label: string) => page.getByLabel(label, { exact: true });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await button('Audit trail').click();
  await expect(page.getByText('Read only')).toBeVisible();
  await field('Search by').selectOption('person');
  await field('Person or system ID').fill(approver);
  await field('Role in the action').selectOption('approver');
  await button('Search').click();
  const original = { by: 'person', person: approver, as: 'approver' };
  await expect(page.getByText('1 of 1 loaded records · Older records available')).toBeVisible();
  expect(calls).toEqual([original]);
  const first = page.locator('summary').filter({ hasText: 'role.granted' });
  await expect(first).toContainText('approved by user_1111…1111');
  await expect(first).toContainText('user_0000…0000');
  await expect(first).toContainText('Sample');
  await expect(first).toContainText('for user_3333…3333');
  await expect(first).toContainText('two-person');
  await expect(first).toContainText('req_22222…2222');
  await expect(first.locator('del')).toHaveText(['—', 'was present', 'ADMIN']);
  await expect(first.locator('ins')).toHaveText(['now present', '—', 'SUPER_ADMIN']);
  await first.click();
  await expect(page.getByText('audit_one')).toBeVisible();
  for (const ref of [actor, approver, behalf, request]) {
    await expect(page.locator('dd').filter({ hasText: ref })).toBeVisible();
  }
  await expect(page.getByText('Synthetic record')).toBeVisible();
  await first.click();
  await field('From (IST)').fill('2026-12-25');
  await expect(page.getByText('No loaded records match these filters.')).toBeVisible();
  await expect(button('Load older records')).toBeEnabled();
  await button('Clear filters').click();
  await field('Person or system ID').fill(actor);
  await expect(page.getByText('Records · approver · ' + approver)).toBeVisible();
  await button('Load older records').click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(first).toBeVisible();
  await button('Load older records').click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const more = { ...original, after: cursor };
  await expect(page.getByText('2 of 2 loaded records')).toBeVisible();
  expect(calls).toEqual([original, more, more]);
  await expect(button('Load older records')).toHaveCount(0);
  const second = page.locator('summary').filter({ hasText: 'role.revoked' });
  await expect(second).toContainText('step up');
  await expect(second).not.toContainText('approved by');
  await field('Person or system ID').fill(approver);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('audit', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button('Menu')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach('audit-phone', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await field('From (IST)').fill('2026-12-24');
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await expect(page.getByText('1 of 2 loaded records')).toBeVisible();
  await field('To (IST)').fill('2026-12-23');
  await expect(page.getByRole('alert')).toContainText('From must be on or before To');
  await field('From (IST)').fill('2026-12-23');
  await expect(first).toHaveCount(0);
  await expect(second).toBeVisible();
  await field('Action').selectOption('role.granted');
  await expect(page.getByText('No loaded records match these filters.')).toBeVisible();
  await field('To (IST)').fill('2026-12-24');
  await expect(first).toBeVisible();
  await expect(second).toHaveCount(0);
  await button('Clear filters').click();
  await expect(page.locator('summary')).toHaveCount(2);
  await expect(field('To (IST)')).toHaveValue('');
  await expect(field('From (IST)')).toHaveValue('');
  await expect(field('Action')).toHaveValue('');
  expect(calls).toHaveLength(3);
  await button('Clear').click();
  await expect(page.locator('summary')).toHaveCount(0);
  await field('Search by').selectOption('request');
  await field('Correlation ID').fill(request);
  await button('Search').click();
  await expect(page.getByText('No records match this search.')).toBeVisible();
  expect(calls.at(-1)).toEqual({ by: 'request', correlationId: request });
  expect(unexpected).toEqual([]);
});
