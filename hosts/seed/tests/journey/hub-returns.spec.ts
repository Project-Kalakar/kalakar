/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

// Browser-only synthetic receipts. No account, inventory or money changes.
const id = (n: number) => '01920000-0000-7000-8000-' + String(n).padStart(12, '0');
const first = {
  request: id(1),
  order: 'order_' + '1'.repeat(26),
  piece: 'piece_' + '2'.repeat(26),
  claim: 'RET.DAMAGED_IN_TRANSIT',
  deliveredAt: '2026-09-01T10:00:00.000Z',
  requestedAt: '2026-09-02T10:00:00.000Z',
  decidedAt: '2026-09-03T10:00:00.000Z',
  isSynthetic: true,
};
const next = {
  ...first,
  request: id(2),
  order: 'order_' + '3'.repeat(26),
  piece: 'piece_' + '4'.repeat(26),
  claim: 'RET.MISDESCRIBED',
  requestedAt: '2026-09-02T11:00:00.000Z',
  decidedAt: '2026-09-04T11:00:00.000Z',
};
for (const width of [390, 1440]) {
  test('Inspect a returned piece at ' + String(width), async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    let intake = false,
      reads = 0,
      hold = true,
      failRead = false;
    let items: unknown[] = [first, next];
    const writes: unknown[] = [],
      unexpected: string[] = [];
    let release!: () => void;
    const pending = new Promise<boolean>((resolve) => {
      release = () => {
        resolve(true);
      };
    });
    await page.route('**/api/ops/**', async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.slice('/api/ops'.length);
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === '/session')
        return reply({
          userRef: 'user_' + '1'.repeat(26),
          isSynthetic: true,
          elevatedUntil: null,
          sessionExpiresAt: '2099-01-01T10:00:00.000Z',
          mayApprove: false,
          permissions: intake ? ['hub.intake'] : [],
        });
      if (path === '/hubs')
        return reply([
          {
            hub: id(3),
            code: 'TEST',
            name: 'Sample hub',
            city: 'Sample',
            pincode: '000000',
            active: true,
          },
        ]);
      if (path === '/today')
        return reply({
          waiting: { intake: 0, inspect: 0, rework: 0, pack: 0, dispatch: 0 },
          oldestInspect: null,
          exceptions: { open: 0, overdue: 0, oldest: null },
          batches: [],
        });
      if (path === '/returns') {
        reads++;
        if (failRead) return route.fulfill({ status: 503 });
        return reply(items);
      }
      if (path === '/returns/receive') {
        writes.push(req.postDataJSON());
        if (hold) {
          await pending;
          return route.fulfill({ status: 503 });
        }
        items = items.length === 2 ? [first] : [];
        return route.fulfill({ status: 204 });
      }
      unexpected.push(path);
      return route.fulfill({ status: 404 });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const refresh = button('Refresh returns'),
      yes = button('Claim confirmed'),
      no = button('Claim not confirmed');
    const inspect = page.getByTitle('Inspect ' + next.piece, { exact: true });
    const card = page.getByRole('region', { name: 'Receive ' + next.piece });
    await page.goto('http://localhost:4319/returns');
    await expect(page.getByText(/Intake permission is required/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Returns', exact: true })).toHaveCount(0);
    expect(reads).toBe(0);
    intake = true;
    await page.reload();
    await expect(yes).toBeVisible();
    const queue = page.getByRole('table', { name: 'Returns to receive' });
    for (const [item, approved] of [
      [first, '03 Sep 2026, 15:30'],
      [next, '04 Sep 2026, 16:30'],
    ] as const) {
      const row = queue.locator('tr').filter({ has: page.getByTitle('Inspect ' + item.piece) });
      await expect(row.getByText(approved, { exact: true })).toBeVisible();
    }
    await expect(page.getByText('03 Sep 2026, 15:30 IST', { exact: true })).toBeVisible();
    await inspect.press('Enter');
    await expect(card).toBeFocused();
    await expect(card.getByText('04 Sep 2026, 16:30 IST', { exact: true })).toBeVisible();
    await expect(card.getByRole('heading', { name: 'Not as described' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
    await info.attach('receipt-' + String(width), {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    });
    await no.click();
    await expect(refresh).toBeDisabled();
    await expect(yes).toBeDisabled();
    await expect(inspect).toBeDisabled();
    release();
    await expect(page.getByText(/Refresh returns to check receipt/)).toBeVisible();
    await expect(no).toBeDisabled();
    await expect(yes).toBeDisabled();
    hold = false;
    await refresh.click();
    await inspect.press('Enter');
    await expect(card).toBeFocused();
    failRead = true;
    await no.click();
    await expect(page.getByText(/received: the claim did not hold/)).toBeVisible();
    await expect(button('Try again')).toBeVisible();
    await expect(yes).toHaveCount(0);
    failRead = false;
    await button('Try again').click();
    await expect(page.getByRole('heading', { name: first.piece })).toBeVisible();
    await expect(inspect).toHaveCount(0);
    await yes.click();
    await expect(page.getByText(/received: the claim held/)).toBeVisible();
    await expect(page.getByText('No approved return is on its way back.')).toBeVisible();
    expect(writes).toEqual([
      { request: next.request, confirmed: false },
      { request: next.request, confirmed: false },
      { request: first.request, confirmed: true },
    ]);
    for (const invalid of [
      { ...next, isSynthetic: false },
      { ...next, decidedAt: null },
    ]) {
      items = [first, invalid];
      await refresh.click();
      await expect(page.getByText(/queue could not be verified/)).toBeVisible();
      await expect(yes).toHaveCount(0);
      items = [first];
      await refresh.click();
      await expect(yes).toBeVisible();
    }
    expect(unexpected).toEqual([]);
  });
}
