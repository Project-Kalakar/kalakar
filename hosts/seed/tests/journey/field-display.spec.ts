/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

test('offline visits preserve sealed entries and stop on a changed or expired preparation at 390 and 1440', async ({
  page,
}, info) => {
  const now = '2026-12-24T00:00:00.000Z';
  const key = 'kalakar-field-kit';
  const queue = 'kalakar-field-queue';
  const id = '019b1000-0000-7000-8000-000000000001';
  const craft = 'craft_' + '2'.repeat(26);
  const visitor = 'user_' + '0'.repeat(26);
  const other = 'user_' + '1'.repeat(26);
  const attempted: string[] = [];
  await page.clock.install({ time: new Date(Date.parse(now) - 60000) });
  await page.clock.pauseAt(new Date(now));
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path !== '/api/admin/session') attempted.push(path);
    return route.abort('internetdisconnected');
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
  const publicKey = await page.evaluate(async () => {
    const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ]);
    return crypto.subtle.exportKey('jwk', pair.publicKey);
  });
  const kit = {
    visitor,
    clusterId: id,
    clusterName: 'Synthetic valley',
    keyId: 'synthetic',
    publicKey,
    issuedAt: now,
    expiresAt: '2026-12-24T00:01:00.000Z',
  };
  const put = async (name: string, text: string) =>
    page.evaluate(
      ([k, v]) => {
        localStorage.setItem(k, v);
      },
      [name, text] as const,
    );
  const kept = async () => page.evaluate((k) => localStorage.getItem(k), queue);
  await put(key, JSON.stringify(kit));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const submit = button('Keep applicant on this phone');
  const form = page.getByRole('form', { name: 'Capture an applicant with no signal' });
  const fill = async () => {
    await form.getByLabel('Full name').fill('Offline synthetic name');
    await form.getByLabel('Phone').fill('+919876501002');
    await form.getByLabel('Craft').fill(craft);
    await form.getByLabel('I saw their work being made at this visit').check();
  };
  await expect(page.getByRole('heading', { name: kit.clusterName })).toBeVisible();
  await expect(page.getByText('0 applicants are waiting to be sent.')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await info.attach('field-phone', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await fill();
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    if (!original) throw new Error('Missing storage');
    Storage.prototype.setItem = function () {
      Object.defineProperty(Storage.prototype, 'setItem', original);
      throw new DOMException('Synthetic refusal', 'QuotaExceededError');
    };
  });
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('could not save the change');
  expect(await kept()).toBeNull();
  await expect(form.getByLabel('Full name')).toHaveValue('Offline synthetic name');
  await submit.click();
  await expect(page.getByText('1 applicant is waiting to be sent.')).toBeVisible();
  await expect(form.getByLabel('Full name')).toHaveValue('');
  const original = (await kept()) ?? '';
  expect(original).not.toContain('Offline synthetic name');
  expect(original).not.toContain('9876501002');
  expect(original).toContain(visitor);
  for (const changed of [
    { ...kit, clusterId: '019b1000-0000-7000-8000-000000000002' },
    { ...kit, keyId: 'different' },
    { ...kit, expiresAt: '2026-12-25T00:01:00.000Z' },
  ]) {
    await put(key, JSON.stringify(changed));
    await page.evaluate(() => {
      window.dispatchEvent(new Event('storage'));
    });
    await expect(page.getByText(/missing, changed or expired/)).toBeVisible();
    expect(await kept()).toBe(original);
    await put(key, JSON.stringify(kit));
    await page.reload();
    await expect(submit).toBeVisible();
  }
  // Change the preparation after submit, while the phone is sealing the entry.
  await fill();
  await form.evaluate(
    (element, [name, changed]) => {
      (element as HTMLFormElement).requestSubmit();
      localStorage.setItem(name, changed);
    },
    [key, JSON.stringify({ ...kit, visitor: other })] as const,
  );
  await expect(page.getByText(/missing, changed or expired/)).toBeVisible();
  expect(await kept()).toBe(original);
  await put(key, JSON.stringify(kit));
  await page.reload();
  await expect(submit).toBeVisible();
  await put(key, JSON.stringify({ ...kit, visitor: other }));
  await fill();
  await submit.click();
  await expect(submit).toHaveCount(0);
  await expect(page.getByText(/missing, changed or expired/)).toBeVisible();
  expect(await kept()).toBe(original);
  await page.reload();
  await expect(page.getByText('0 applicants are waiting to be sent.')).toBeVisible();
  await put(key, JSON.stringify(kit));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await expect(page.getByText('1 applicant is waiting to be sent.')).toBeVisible();
  await info.attach('field', { body: await page.screenshot(), contentType: 'image/png' });
  await fill();
  const mixed = original.slice(0, -1) + ',{}]';
  await put(queue, mixed);
  await submit.click();
  await expect(page.getByRole('alert')).toContainText('could not read the sealed queue');
  expect(await kept()).toBe(mixed);
  for (const damaged of [
    '{',
    '{}',
    mixed,
    original.replace('[{', '[{"future":true,'),
    original.replace(/"visitor":"[^"]+"/, '"visitor":""'),
    original.replace(/"v":1/, '"v":2'),
    original.replace(/"applicantId":"[^"]+"/, '"applicantId":"wrong"'),
    original.replace(/"capturedAt":"[^"]+"/, '"capturedAt":"bad"'),
  ]) {
    await put(queue, damaged);
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('could not read the sealed queue');
    await expect(submit).toHaveCount(0);
    expect(await kept()).toBe(damaged);
  }
  await put(queue, original);
  await page.reload();
  await expect(submit).toBeVisible();
  await page.clock.fastForward(59999);
  await expect(submit).toBeVisible();
  await page.clock.fastForward(1);
  await expect(submit).toHaveCount(0);
  await expect(page.getByText(/missing, changed or expired/)).toBeVisible();
  await button('Back to sign-in').click();
  await expect(page.getByRole('heading', { name: 'Staff sign-in' })).toBeVisible();
  await expect(button('Capture applicants with no signal')).toHaveCount(0);
  // The cached shell can open in airplane mode even when preparation has expired.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'onLine', { value: false });
  });
  await page.reload();
  await expect(page.getByText(/missing, changed or expired/)).toBeVisible();
  await expect(submit).toHaveCount(0);
  expect(await kept()).toBe(original);
  expect(attempted).toEqual([]);
});

test('sending offline visits keeps another visitor’s entries and reports partial progress before a retry', async ({
  page,
}) => {
  const now = '2026-12-24T00:00:00.000Z';
  const id = (n: number) => '019b1000-0000-7000-8000-00000000000' + String(n);
  const clusterId = id(1);
  const visitor = 'user_' + '0'.repeat(26);
  const other = 'user_' + '1'.repeat(26);
  // Synthetic envelope shapes only. The intercept never sends them to a service.
  function entry(n: number, who = visitor) {
    return {
      visitor: who,
      capturedAt: now,
      applicantId: id(n),
      sealed: {
        applicantId: id(n),
        v: 1,
        keyId: '0'.repeat(16),
        iv: '1'.repeat(16),
        epk: { kty: 'EC', crv: 'P-256', x: '2'.repeat(43), y: '3'.repeat(43) },
        data: '4'.repeat(32),
      },
    };
  }
  const entries = [entry(2), entry(3, other), entry(4), entry(5)];
  const queue = 'kalakar-field-queue';
  const sent: unknown[] = [];
  const unexpected: string[] = [];
  let loads = 0;
  await page.route('**/api/admin/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply({
        userRef: visitor,
        isSynthetic: true,
        mayApprove: false,
        elevatedUntil: null,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        permissions: ['artisan.view', 'artisan.create'],
      });
    if (path === '/api/admin/overview') return reply({ at: now, synthetic: true });
    if (path === '/api/admin/artisans/clusters')
      return reply([
        {
          id: clusterId,
          code: 'SAMPLE',
          name: 'Synthetic cluster',
          stateCode: 'HP',
          district: 'Sample',
          batchWeekday: 4,
          status: 'active',
          statusReasonCode: null,
          openedAt: '2026-12-01',
        },
      ]);
    if (path === '/api/admin/artisans/applicants') {
      loads++;
      return reply([]);
    }
    if (path === '/api/admin/artisans/applicants/capture-sealed') {
      sent.push(route.request().postDataJSON());
      if (sent.length === 2)
        return route.fulfill({ status: 422, json: { status: 422, title: 'Synthetic refusal' } });
      if (sent.length === 3) return route.abort('internetdisconnected');
      return reply({
        applicantId: id(sent.length === 1 ? 2 : 5),
        clusterId,
        state: 'visited',
        registeredAt: now,
        visitedAt: now,
        craft: null,
      });
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const stored = async () => page.evaluate((k) => localStorage.getItem(k), queue);
  const put = async (text: string) =>
    page.evaluate(
      ([k, v]) => {
        localStorage.setItem(k, v);
      },
      [queue, text] as const,
    );
  await put(JSON.stringify(entries));
  await button('Artisans').click();
  const panel = page.getByRole('region', { name: 'Captured with no signal' });
  await expect(panel).toContainText('3 applicants captured');
  await expect.poll(() => loads).toBe(1);
  await button('Send them now').click();
  await expect(panel).toContainText('could not reach the server');
  await expect(panel).toContainText('1 sent.');
  await expect(panel).toContainText('Synthetic refusal');
  await expect(panel).toContainText('1 applicant captured');
  await expect.poll(() => loads).toBe(2);
  expect(sent).toEqual([entry(2).sealed, entry(4).sealed, entry(5).sealed]);
  expect(JSON.parse((await stored()) ?? 'null')).toEqual([entry(3, other), entry(5)]);
  await button('Send them now').click();
  await expect(button('Send them now')).toHaveCount(0);
  await expect(panel).not.toContainText('Synthetic refusal');
  expect(sent).toEqual([entry(2).sealed, entry(4).sealed, entry(5).sealed, entry(5).sealed]);
  expect(JSON.parse((await stored()) ?? 'null')).toEqual([entry(3, other)]);
  await button('Overview').click();
  const damaged = JSON.stringify([...entries, entry(2)]);
  await put(damaged);
  await button('Artisans').click();
  await expect(page.getByRole('alert')).toContainText('could not read the sealed queue');
  await expect(button('Send them now')).toHaveCount(0);
  expect(await stored()).toBe(damaged);
  expect(unexpected).toEqual([]);
});
