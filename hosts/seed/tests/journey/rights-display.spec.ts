/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

// Browser-only examples. No real subjects, requests, approvals or erasures.
test.use({ serviceWorkers: 'block', timezoneId: 'America/Los_Angeles' });

test('rights intake, India deadlines and second-person controls at 390 and 1440', async ({
  page,
}, info) => {
  const person = 'user_' + '0'.repeat(26);
  const other = 'user_' + '1'.repeat(26);
  const subject = 'user_' + '2'.repeat(26);
  const id = (n: number) => 'dsar_' + String(n).padStart(26, '0');
  const now = '2026-12-24T00:00:00.000Z';
  await page.clock.setFixedTime(new Date(now));
  const request = (n: number) => ({
    requestRef: id(n),
    subject: { type: 'buyer', ref: subject },
    type: 'erasure',
    state: 'awaiting_approval',
    requestedBy: other,
    approvedBy: null,
    receivedAt: '2026-12-21T00:00:00.000Z',
    dueAt: '2027-01-01T00:00:00.000Z',
    scope: [
      {
        retentionClass: 'sample',
        disposition: 'retain',
        tokenCount: 1,
        basis: 'Synthetic hold',
        shredNotBefore: null,
        executedAt: null,
      },
    ],
  });
  const requests = [
    { ...request(1), dueAt: now, requestedBy: person },
    { ...request(2), dueAt: '2026-12-31T00:00:00.000Z' },
    { ...request(3), state: 'received', type: 'correction', dueAt: '2026-12-25T00:00:00.000Z' },
    { ...request(4), approvedBy: person },
    { ...request(5), approvedBy: other },
    { ...request(6), state: 'executing', type: 'access_export' },
  ];
  let full = true;
  const lodgements: unknown[] = [];
  const unexpected: string[] = [];
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply({
        userRef: person,
        isSynthetic: true,
        mayApprove: false,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        elevatedUntil: null,
        permissions: full
          ? ['privacy.rights.lodge', 'privacy.erasure.approve', 'privacy.erasure.execute']
          : ['privacy.rights.lodge'],
      });
    if (path === '/api/admin/overview') return reply({ at: now, synthetic: true });
    if (path === '/api/admin/rights') return reply(requests);
    if (path === '/api/admin/rights/lodge') {
      lodgements.push(route.request().postDataJSON());
      if (lodgements.length === 1)
        return reply({ requestRef: id(7), alsoHeldAs: [{ type: 'staff', ref: other }] });
      const code = lodgements.length === 2 ? 'PRIVACY.ERASURE_PENDING' : 'PRIVACY.ERASED';
      return route.fulfill({
        status: 409,
        json: { title: 'Synthetic refusal', status: 409, code },
      });
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const open = page.getByRole('button', { name: 'Rights requests', exact: true });
  const row = (n: number) => page.getByRole('listitem').filter({ hasText: id(n) });
  const command = (n: number, name: string) => row(n).getByRole('button', { name, exact: true });
  const details = async (n: number) => {
    await row(n).locator('summary').click();
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await open.click();
  await expect(page.getByText('6 open · 2 due within a week · 1 overdue')).toBeVisible();
  await expect(row(1)).toContainText('Overdue');
  await expect(row(2)).toContainText('Due within a week');
  await expect(row(3)).toContainText('Due within a week');
  await expect(row(4)).not.toContainText('Due within a week');
  await expect(row(4)).toContainText('erasure · approved');
  await expect(row(4)).toHaveAttribute('data-waiting', 'false');
  await expect(row(1)).toHaveAttribute('data-waiting', 'true');
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('rights', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Menu' })).toBeVisible();
  const fits = async () => {
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  };
  await fits();
  await info.attach('rights-phone', { body: await page.screenshot(), contentType: 'image/png' });
  await details(1);
  await expect(row(1)).toContainText('You cannot approve your own request.');
  await expect(command(1, 'Approve erasure')).toHaveCount(0);
  await expect(command(1, 'Execute erasure')).toHaveCount(0);
  await expect(row(1).getByText('Synthetic hold')).toBeVisible();
  await fits();
  await details(2);
  await expect(command(2, 'Approve erasure')).toBeEnabled();
  await expect(command(2, 'Execute erasure')).toHaveCount(0);
  await details(3);
  await expect(command(3, 'Assess scope')).toBeEnabled();
  await details(4);
  await expect(command(4, 'Execute erasure')).toBeEnabled();
  await expect(command(4, 'Approve erasure')).toHaveCount(0);
  await details(5);
  await expect(row(5)).toContainText('approval conflict');
  await expect(row(5).getByRole('alert')).toContainText('requester and approver match');
  await expect(command(5, 'Execute erasure')).toHaveCount(0);
  await details(5);
  await details(6);
  await expect(command(6, 'Close request')).toHaveCount(0);
  await expect(command(6, 'Mark completed by hand')).toBeEnabled();
  const due = page.getByLabel('Due at (IST)');
  const received = page.getByLabel('Received at (IST)');
  const account = page.getByLabel('Subject account ID');
  const lodge = page.getByRole('button', { name: 'Lodge request' });
  const fill = async () => {
    await page.getByLabel('Subject type').selectOption('buyer');
    await account.fill(subject);
    await page.getByRole('radio', { name: 'A correction' }).check();
    await received.fill('2026-12-23T05:30');
    await due.fill('2026-12-30T00:00');
    await lodge.click();
  };
  await expect(due).toHaveValue('');
  await expect(page.getByRole('radio', { name: 'A copy' })).toBeChecked();
  await fill();
  const receipt = page.getByText('Request ' + id(7) + ' lodged.');
  await expect(receipt).toBeVisible();
  await expect(page.getByText('staff · ' + other)).toBeVisible();
  expect(lodgements).toEqual([
    {
      subject: { type: 'buyer', ref: subject },
      type: 'correction',
      receivedAt: '2026-12-23T00:00:00.000Z',
      dueAt: '2026-12-29T18:30:00.000Z',
    },
  ]);
  await expect(account).toHaveValue('');
  await expect(due).toHaveValue('');
  await fill();
  await expect(page.getByRole('alert')).toContainText('PRIVACY.ERASURE_PENDING');
  await expect(receipt).toHaveCount(0);
  await expect(account).toHaveValue(subject);
  await lodge.click();
  await expect(page.getByRole('alert')).toContainText('PRIVACY.ERASED');
  full = false;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await open.click();
  await details(2);
  await details(4);
  await expect(command(2, 'Approve erasure')).toHaveCount(0);
  await expect(command(4, 'Execute erasure')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
