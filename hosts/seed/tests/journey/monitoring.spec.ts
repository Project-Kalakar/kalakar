/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

// Intercept the browser's reads. No account, login, write or dependency on the laptop stack.
test('mobile monitoring distinguishes samples, missing evidence and open exceptions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 850 });
  const at = '2026-12-21T12:00:00.000Z';
  const permissions = ['system.audit.view', 'payout.view', 'order.view', 'corporate.lead.manage'];
  await page.route('**/api/admin/session', (route) =>
    route.fulfill({
      json: {
        userRef: 'user_' + '0'.repeat(26),
        isSynthetic: true,
        elevatedUntil: null,
        sessionExpiresAt: at,
        permissions,
        mayApprove: false,
      },
    }),
  );
  await page.route('**/api/admin/overview', (route) =>
    route.fulfill({
      json: { at, synthetic: true, payouts: { due: 3, overdue: 1 }, returns: 0 },
    }),
  );
  let empty = false;
  await page.route('**/api/admin/monitoring/recovery', (route) =>
    route.fulfill({
      json: {
        at,
        synthetic: true,
        evidence: empty
          ? {
              state: 'absent',
              reportedAt: null,
              backupAt: null,
              restoredAt: null,
              restoreStartedAt: null,
            }
          : {
              state: 'verified',
              reportedAt: at,
              backupAt: '2026-12-20T10:00:00.000Z',
              restoredAt: at,
              restoreStartedAt: '2026-12-21T11:42:00.000Z',
            },
        sample: empty ? null : { completedAt: at, breaks: 3, late: true },
        balance: empty
          ? null
          : {
              businessDate: '2026-12-20',
              dueDay: '2026-12-21',
              ranAt: at,
              balanced: false,
              chainVerified: false,
            },
        scan: empty
          ? null
          : {
              checkedAt: at,
              unavailable: ['kalakar_payment'],
              tables: [
                {
                  database: 'kalakar_eng_promise',
                  table: 'promise_computation_piece',
                  lastMonth: '2027-12',
                  short: true,
                },
                {
                  database: 'kalakar_order',
                  table: 'processed_event',
                  lastMonth: null,
                  short: true,
                },
              ],
            },
      },
    }),
  );
  await page.route('**/api/admin/monitoring/delivery', (route) =>
    route.fulfill({
      json: {
        synthetic: true,
        at,
        observingSince: at,
        sources: [
          { service: 'payment', counts: { unsent: 2, parked: 4, lagSeconds: 33 } },
          { service: 'ledger', counts: empty ? null : { unsent: 1, parked: 2, lagSeconds: 5 } },
          { service: 'order', counts: { unsent: 0, parked: 0, lagSeconds: null } },
        ],
        hooks: [{ service: 'courier', refused: 7, errors: 3 }],
        payments: empty
          ? { attempts: 0, failed: 0, signature: 0, stale: 0, unknown: 0, duplicates: 0 }
          : { attempts: 41, failed: 2, signature: 1, stale: 2, unknown: 5, duplicates: 6 },
      },
    }),
  );
  await page.route('**/api/admin/monitoring/business', (route) =>
    route.fulfill({
      json: {
        at,
        synthetic: true,
        month: '2026-11-01',
        orders: empty
          ? { paid: 0, averageMinor: null, dispatched: 0, days: null, delivered: 0, returned: 0 }
          : {
              paid: 4,
              averageMinor: '10125',
              dispatched: 4,
              days: '1.25',
              delivered: 4,
              returned: 1,
            },
        supply: empty ? null : { reliable: 1, observed: 2 },
        pipeline: empty
          ? null
          : [
              { kind: 'enquiry', stage: 'received', count: 0 },
              { kind: 'quote', stage: 'draft', count: 3 },
              { kind: 'order', stage: 'draft', count: 1 },
            ],
        due: [{ saga: 'saga_' + '1'.repeat(26), step: 'release', dueAt: at, overdue: true }],
        stuck: [
          {
            engine: 'Order',
            step: 'retry',
            saga: 'saga_' + '2'.repeat(26),
            deadline: null,
            exception: true,
          },
        ],
      },
    }),
  );
  await page.goto('http://localhost:4318/');
  await expect(page.getByRole('heading', { name: 'Admin console' })).toBeVisible();
  const tab = page.getByRole('button', { name: 'Monitoring' });
  const menu = page.getByRole('button', { name: 'Menu' });
  await menu.click();
  await expect(tab).toHaveCount(0);
  permissions.push('artisan.view');
  await page.reload();
  await menu.click();
  await tab.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  for (const text of [
    'Sample data',
    'November 2026',
    '₹101.25',
    '25.0%',
    '1.25',
    '1 of 2',
    'quote · draft',
    'Overdue',
    'Open exception',
    '3 queued · 6 parked',
    '33 s',
    'Full recovery · 18 min',
    'Investigate balance',
    'Overdue · 2026-12-20 · Posting chain failed',
    '3 breaks',
    'kalakar_payment · scan unavailable',
    'kalakar_eng_promise.promise_computation_piece',
    'Review · 2027-12',
    'Review · No partition',
    'Idle',
    '2 of 41',
    '1 bad signature · 2 stale · 5 unknown · 6 duplicates excluded',
    'courier · 7 refused (4xx) · 3 errors',
  ])
    await expect(page.getByText(text).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByText('8', { exact: true })).toBeVisible();
  const segments = page.locator('.pipeline-bar > span');
  await expect(segments).toHaveCount(2);
  await expect(segments.first()).toHaveCSS('flex-grow', '3');
  await expect(segments.last()).toHaveCSS('flex-grow', '1');
  empty = true;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByText('No data', { exact: true })).toHaveCount(3);
  await expect(page.getByText('Corporate reporting is off.')).toBeVisible();
  await expect(segments).toHaveCount(0);
  await expect(page.getByText('No verified record')).toHaveCount(2);
  for (const text of ['No run recorded', 'No sample recorded', 'No completed scan.'])
    await expect(page.getByText(text)).toBeVisible();
  await expect(page.getByText('No attempts')).toBeVisible();
  await expect(page.getByText('Partial count')).toBeVisible();
  await expect(page.getByText('Criteria pending review')).toBeVisible();
});
