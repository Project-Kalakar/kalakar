/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Synthetic fixtures. No payout or bank operation leaves the browser.
const at = '2026-12-25T05:30:00.000Z';
const actor = 'user_' + '1'.repeat(26);
const other = 'user_' + '2'.repeat(26);
const maker = 'artisan_' + '2'.repeat(26);
const piece = 'piece_' + '2'.repeat(26);
const order = 'order_' + '3'.repeat(26);
const payout = 'po_' + '4'.repeat(26);
const payment = {
  payout,
  artisan: maker,
  piece,
  order,
  amountMinor: '37003',
  state: 'failed',
  reasonCode: 'PAYOUT.RAIL_DECLINED',
  dueOn: '2026-12-25',
  deliveredAt: at,
  approvedBy: other,
  releasedBy: null,
  paidAt: null,
  bankReference: null,
  attempts: 1,
};
const deadline = {
  saga: 'saga_' + '3'.repeat(26),
  order,
  piece,
  status: 'awaiting',
  step: 'retry_transfer',
  dueAt: at,
  overdue: true,
  reason: 'PAYOUT.RAIL_DECLINED',
  openExceptions: 2,
};
for (const width of [390, 1440]) {
  test(
    'payout deadlines, access and manual retries at ' + String(width),
    async ({ page }, info) => {
      let writable = true;
      let maySeeReserve = true;
      let unmatched = false;
      let broken = true;
      let state = 'failed';
      let approver = other;
      const attempts: unknown[] = [];
      const failures: unknown[] = [];
      const receipts: unknown[] = [];
      const unexpected: string[] = [];
      await page.setViewportSize({ width, height: 900 });
      await page.route('**/api/admin/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.slice('/api/admin'.length);
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === '/session')
          return reply({
            userRef: actor,
            isSynthetic: true,
            elevatedUntil: null,
            mayApprove: false,
            sessionExpiresAt: '2099-01-01T00:00:00.000Z',
            permissions: [
              'payout.view',
              ...(writable ? ['payout.release', 'payout.reserve.adjust'] : []),
              ...(maySeeReserve ? ['payout.reserve.view'] : []),
            ],
          });
        if (path === '/overview') return reply({ at, synthetic: true });
        if (path === '/payouts/open')
          return reply([
            {
              ...payment,
              state,
              reasonCode: state === 'failed' ? payment.reasonCode : null,
              approvedBy: approver,
              attempts: 1 + Math.max(0, attempts.length - 1),
            },
          ]);
        if (path === '/payouts/due-soon')
          return reply([{ ...deadline, order: unmatched ? 'order_' + '6'.repeat(26) : order }]);
        if (path === '/payouts/balances') {
          if (broken) {
            broken = false;
            return route.fulfill({
              status: 503,
              json: { status: 503, title: 'Synthetic balance unavailable' },
            });
          }
          return reply([
            {
              artisan: maker,
              owedMinor: '37003',
              advancesMinor: '0',
              paidMinor: '29009',
              monthPaidMinor: '10001',
              monthCount: 1,
            },
            {
              artisan: 'artisan_' + '1'.repeat(26),
              owedMinor: '2099',
              advancesMinor: '2000',
              paidMinor: '30000',
              monthPaidMinor: '29999',
              monthCount: 2,
            },
          ]);
        }
        if (path === '/payouts/reserve' && maySeeReserve)
          return reply({
            balanceMinor: '50000',
            dueMinor: '39102',
            coverageBp: 12787,
            movements: [],
          });
        if (path === '/ledger/accounts')
          return reply([
            {
              code: '1010',
              name: 'Sample reserve',
              type: 'asset',
              debitMinor: '50000',
              creditMinor: '12301',
            },
          ]);
        if (path === '/ledger/trial-balances') {
          // Simulate contradictory responses as well as a consistent proof.
          const proof = {
            businessDate: '2026-12-25',
            debitMinor: '50000',
            creditMinor: '50000',
            postings: '50',
            chainVerified: true,
            coverageBp: null,
            balanced: true,
            ranAt: at,
          };
          return reply([
            { ...proof, chainVerified: false },
            { ...proof, businessDate: '2026-12-24', creditMinor: '49999' },
            { ...proof, businessDate: '2026-12-23', balanced: false },
            { ...proof, businessDate: '2026-12-22' },
          ]);
        }
        if (path === '/payouts/start' && writable) {
          attempts.push(request.postDataJSON());
          if (attempts.length === 1)
            return route.fulfill({
              status: 503,
              json: { status: 503, title: 'Synthetic refusal' },
            });
          state = 'releasing';
          return reply({ ...payment, state });
        }
        if (path === '/payouts/failed' && writable) {
          failures.push(request.postDataJSON());
          state = 'failed';
          return reply({ ...payment, state });
        }
        if (path === '/payouts/paid' && writable) {
          receipts.push(request.postDataJSON());
          return route.fulfill({
            status: 409,
            json: { status: 409, title: 'Synthetic stale transfer', code: 'LEDGER.WRONG_STATE' },
          });
        }
        unexpected.push(path);
        return route.fulfill({ status: 403, json: { status: 403, title: 'Unexpected operation' } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const tab = (name: string) => page.getByRole('tab', { name: new RegExp(name) });
      const open = async () => {
        await page.goto('/');
        if (width === 390) await button('Menu').click();
        await button('Payouts').click();
      };
      const shot = async (name: string) => {
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
          .toBe(0);
        await page.evaluate(() => {
          window.scrollTo(0, 0);
        });
        await info.attach(name + '-' + String(width), {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        });
      };
      await open();
      await expect(page.getByText(/Synthetic balance unavailable/)).toBeVisible();
      await button('Try again').click();
      const totals = page.locator('dl.pay-totals');
      for (const value of ['₹370.03', '₹391.02', '₹400', '3 payments'])
        await expect(totals).toContainText(value);
      await expect(totals.locator('[data-late=true]')).toHaveText('1');
      await expect(totals).toContainText('1 payout · 1 overdue');
      await expect(totals).toContainText('2 artisans owed');
      await expect
        .poll(() => page.getByRole('tablist').evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBe(0);
      const due = page.getByRole('list', { name: 'Due payouts' });
      for (const value of [
        maker,
        '11:00 IST',
        'overdue',
        'Open exceptions · 2',
        'PAYOUT.RAIL_DECLINED',
      ])
        await expect(due).toContainText(value);
      await shot('due');
      await button('View payout').click();
      await expect(tab('Record a manual payout')).toBeFocused();
      const start = button('I am paying this one now');
      await start.click();
      await expect(page.getByText(/Synthetic refusal/)).toBeVisible();
      await start.click();
      await expect(page.getByLabel('Why it failed')).toHaveValue('');
      expect(attempts).toHaveLength(2);
      expect(attempts[0]).toEqual(attempts[1]);
      expect(attempts[0]).toMatchObject({ payout, attempt: expect.any(String) });
      await shot('transfer');
      await button('It failed').click();
      expect(failures).toEqual([]);
      await page.getByLabel('Why it failed').selectOption('rail_declined');
      await button('It failed').click();
      await expect(start).toBeVisible();
      expect(failures).toEqual([{ payout, attemptNo: 2, failure: 'rail_declined' }]);
      await start.click();
      await expect(page.getByLabel('Why it failed')).toBeVisible();
      expect(attempts[2]).not.toEqual(attempts[1]);
      await page.getByLabel('The bank’s reference').fill('SYNTHETIC-REF');
      await button('Paid').click();
      await expect(page.getByText(/Synthetic stale transfer/)).toBeVisible();
      expect(receipts).toEqual([{ payout, attemptNo: 3, bankReference: 'SYNTHETIC-REF' }]);
      await tab('Balances').click();
      const balances = page.getByRole('list', { name: 'Artisan balances' });
      await expect(balances).toContainText('₹290.09');
      await expect(balances).toContainText('₹100.01');
      await expect(balances).toContainText('₹20');
      await shot('balances');
      await tab('Balances').press('End');
      await expect(tab('Daily trial balance')).toBeFocused();
      await expect(page.getByText('The posting chain is broken.')).toBeVisible();
      const checks = page.getByRole('list', { name: 'Daily checks' });
      await expect(checks.locator('[data-broken=true]')).toHaveCount(3);
      await expect(checks.locator('strong')).toHaveText([
        '2026-12-25 · Unbalanced',
        '2026-12-24 · Unbalanced',
        '2026-12-23 · Unbalanced',
        '2026-12-22 · Balanced',
      ]);
      await expect(page.getByRole('list', { name: 'Chart of accounts' })).toContainText('₹123.01');
      await shot('trial');
      await tab('Daily trial balance').press('ArrowRight');
      await expect(tab('Due within 48 hours')).toBeFocused();
      await tab('Due within 48 hours').press('ArrowLeft');
      await expect(tab('Daily trial balance')).toBeFocused();
      await tab('Reserve').click();
      await expect(page.getByLabel('Reserve balance')).toContainText('127.87');
      await expect(button('Record it')).toBeVisible();
      await shot('reserve');
      approver = actor;
      await open();
      await button('View payout').click();
      await expect(page.getByRole('list', { name: 'Open payouts' })).toContainText(piece);
      await expect(page.getByText(/A different founder must record the result/)).toBeVisible();
      await expect(button('It failed')).toHaveCount(0);
      await expect(button('Paid')).toHaveCount(0);
      writable = false;
      approver = other;
      unmatched = true;
      await open();
      await expect(totals).toContainText('A matching open payout is missing.');
      await expect(due).toContainText('Awaiting ledger');
      await expect(button('View payout')).toHaveCount(0);
      await tab('Record a manual payout').click();
      await expect(page.getByRole('list', { name: 'Open payouts' })).toContainText(piece);
      await expect(button('It failed')).toHaveCount(0);
      await expect(button('Paid')).toHaveCount(0);
      await tab('Reserve').click();
      await expect(button('Record it')).toHaveCount(0);
      maySeeReserve = false;
      await open();
      await expect(due).toBeVisible();
      await expect(tab('Reserve')).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
}
