/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

test('piece state, location and hold order stay separate at 390 and 1440', async ({
  page,
}, info) => {
  const now = '2026-12-24T00:00:00.000Z';
  const id = '019b1000-0000-7000-8000-000000000001';
  const artisan = 'artisan_' + '1'.repeat(26);
  const other = 'artisan_' + '3'.repeat(26);
  const craft = 'craft_' + '2'.repeat(26);
  const actor = 'user_' + '0'.repeat(26);
  const ref = (n: number) => 'piece_' + String(n).repeat(26);
  // All amounts, measures and rule responses in this browser are synthetic.
  const item = {
    piece: ref(1),
    artisan,
    craft,
    clusterId: id,
    state: 'sold',
    stateChangedAt: now,
    location: 'at_hub',
    locationChangedAt: now,
    stockPosture: 'hub_held',
    holdRule: 'fragile',
    holdRulesVersion: 1,
    dimensionsMm: { length: 121, width: 72, height: 41 },
    weightG: 321,
    verificationRef: '000000000001',
    primaryAsset: null,
    shopPriceMinor: '184050',
    pricingVersion: 'test',
    agreedPayoutMinor: null,
    tag: { tagId: id, seq: 2, printedAt: now, printedBy: actor },
    createdAt: now,
  };
  const list = [
    item,
    {
      ...item,
      piece: ref(2),
      state: 'reserved',
      location: 'with_artisan',
      stockPosture: 'village_held',
      holdRule: null,
      holdRulesVersion: null,
      verificationRef: null,
      tag: null,
      weightG: null,
      dimensionsMm: null,
      shopPriceMinor: null,
    },
    {
      ...item,
      piece: ref(3),
      state: 'listed',
      location: 'in_transit',
      verificationRef: '000000000003',
      tag: null,
    },
    // Use different totals so a swapped listed and reserved count fails.
    {
      ...item,
      piece: ref(4),
      state: 'listed',
      location: 'at_hub',
      verificationRef: '000000000004',
      tag: null,
    },
  ];
  let full = true;
  let active = true;
  const reads: string[] = [];
  const unexpected: string[] = [];
  const creates: unknown[] = [];
  const refresh = Promise.withResolvers<boolean>();
  let reprinted = false;
  let delayed = 0;
  const requests: unknown[] = [];
  const firstPrint = Promise.withResolvers<boolean>();
  let printed = false;
  let delayedPrint = 0;
  const printBodies: unknown[] = [];
  const pending = 'kalakar-hold-rules-request';
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply({
        userRef: actor,
        isSynthetic: true,
        mayApprove: false,
        elevatedUntil: null,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        permissions: full
          ? ['piece.view', 'piece.create', 'piece.edit', 'engine.rule_version.approve']
          : ['piece.view'],
      });
    if (path === '/api/admin/overview') return reply({ at: now, synthetic: true });
    if (path === '/api/admin/pieces/hold-rules')
      return reply(
        active
          ? { inForce: { version: 1, since: now }, proposable: null }
          : { inForce: null, proposable: { version: 1, bodyHash: 'synthetic' } },
      );
    if (path === '/api/admin/pieces/hold-rules/request' && full) {
      requests.push(route.request().postDataJSON());
      return reply({ requestId: id, expiresAt: '2099-01-01T00:00:00.000Z' });
    }
    if (path === '/api/admin/pieces/tags/print' && full) {
      printBodies.push(route.request().postDataJSON());
      if (printBodies.length === 1) return route.abort('connectionreset');
      printed = true;
      return reply({ ...item, piece: ref(3), tag: { ...item.tag, seq: 1 } });
    }
    if (path === '/api/admin/pieces/tags/reprint' && full) {
      reprinted = true;
      item.tag = { ...item.tag, tagId: '019b1000-0000-7000-8000-000000000003', seq: 3 };
      return reply(item);
    }
    if (path === '/api/admin/pieces/list') {
      if (reprinted) {
        delayed++;
        await refresh.promise;
      }
      if (printed) {
        delayedPrint++;
        await firstPrint.promise;
      }
      const result = printed
        ? list.map((entry) =>
            entry.piece === ref(3) ? { ...entry, tag: { ...item.tag, seq: 1 } } : entry,
          )
        : list;
      return reply(route.request().postData()?.includes(other) ? [] : result);
    }
    if (path === '/api/admin/pieces/create' && full) {
      creates.push(route.request().postDataJSON());
      if (creates.length === 1) return route.abort('connectionreset');
      return reply({ ...item, state: 'draft', location: 'with_artisan' });
    }
    if (path === '/api/admin/pieces/tags/codes' && full) {
      reads.push(path);
      return reply({ synthetic: true, reasons: ['TAG.DAMAGED', 'TAG.REPLACED'] });
    }
    if (path === '/api/admin/pieces/evidence/codes') {
      reads.push(path);
      return reply({ condition: [], notReady: [], retirement: [], synthetic: true });
    }
    if (['/api/admin/pieces/condition/list', '/api/admin/pieces/ready/list'].includes(path)) {
      reads.push(path);
      return reply([]);
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const open = (n: number) => button('Open ' + ref(n));
  const show = page.getByRole('form', { name: "Show a maker's pieces" });
  const lookup = async (maker: string) => {
    await show.getByLabel('Artisan').fill(maker);
    await button('Show pieces').click();
  };
  const create = page.getByRole('form', { name: 'Create a piece' });
  const load = async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await button('Pieces').click();
  };
  const fits = async () => {
    await expect(button('Menu')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBe(0);
  };
  await load();
  await expect(
    page.getByRole('list', { name: 'Hold rules in order' }).getByRole('listitem'),
  ).toHaveText([
    'Rule 1Corporate stock',
    'Rule 2High value',
    'Rule 3Fragile',
    'Rule 4Proven seller',
  ]);
  await expect(create).toHaveCount(0);
  await lookup(artisan);
  const table = page.getByRole('table', { name: 'Pieces of ' + artisan });
  const row = table.getByRole('row').filter({ hasText: ref(1) });
  await expect(row.getByRole('cell', { name: 'sold', exact: true })).toBeVisible();
  await expect(row.getByRole('cell', { name: 'at hub', exact: true })).toBeVisible();
  await expect(row).toContainText('hub held · fragile (hold rules v1)');
  await expect(page.getByText('4 pieces · 2 listed · 1 reserved')).toBeVisible();
  expect(reads).toEqual([]);
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('pieces', { body: await page.screenshot(), contentType: 'image/png' });
  await open(1).click();
  const heading = page.getByRole('heading', { name: ref(1) });
  await expect(heading).toBeFocused();
  await expect(open(1)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByText('121 × 72 × 41 mm')).toBeVisible();
  await expect(page.getByText('321 g')).toBeVisible();
  await expect(page.getByText('₹1,840.50')).toBeVisible();
  await expect(page.getByText('Reprint the tag')).toBeVisible();
  expect(reads).toEqual(['/api/admin/pieces/tags/codes']);
  await page.setViewportSize({ width: 390, height: 844 });
  await fits();
  await heading.evaluate((node) => {
    node.scrollIntoView();
  });
  await info.attach('piece-phone', { body: await page.screenshot(), contentType: 'image/png' });
  await button('Reports and notes').click();
  await expect(page.getByText('No ready report yet.')).toBeVisible();
  await expect(page.getByText('Reprint the tag')).not.toBeVisible();
  await fits();
  await button('Tag').click();
  await expect(page.getByText('Reprint the tag')).toBeVisible();
  await page.getByText('Reprint the tag').click();
  await button('Record the reprint').click();
  await expect.poll(() => delayed).toBe(1);
  await expect(button('Record the reprint')).toBeDisabled();
  refresh.resolve(true);
  await expect(page.getByText(/^Tag 3 put on/)).toBeVisible();
  await page.getByText('Reprint the tag').click();
  await expect(button('Record the reprint')).toBeEnabled();
  await button('Close piece').click();
  await expect(open(1)).toBeFocused();
  await expect(heading).toHaveCount(0);
  await open(2).click();
  await expect(page.getByText('No reference yet')).toBeVisible();
  await expect(page.getByText('321 g')).toHaveCount(0);
  await open(3).click();
  const print = button('Record tag printed');
  await print.click();
  await expect(page.getByRole('alert')).toContainText('could not reach the server');
  await print.click();
  await expect.poll(() => delayedPrint).toBe(1);
  await expect(print).toBeDisabled();
  expect(printBodies).toHaveLength(2);
  expect(printBodies[0]).toEqual(printBodies[1]);
  firstPrint.resolve(true);
  await expect(page.getByText(/^Tag 1 put on/)).toBeVisible();
  await lookup(other);
  await expect(page.getByText('No piece of ' + other + ' yet.')).toBeVisible();
  await expect(table).toHaveCount(0);
  await expect(page.getByText(/^Tag 1 put on/)).toHaveCount(0);
  await button('Create a piece').click();
  await create.getByLabel('Artisan').fill(artisan);
  await create.getByLabel('Craft').fill(craft);
  const where = create.getByLabel('Where it is kept');
  await where.selectOption('hub_held');
  await create.getByLabel('Length (mm)').fill('100');
  await button('Create piece').click();
  await expect(create.locator('..').getByRole('alert')).toContainText('all three measurements');
  await create.getByLabel('Width (mm)').fill('10');
  await create.getByLabel('Height (mm)').fill('3');
  await button('Create piece').click();
  await expect(create.locator('..').getByRole('alert')).toContainText('at least one matching rule');
  expect(creates).toEqual([]);
  await create.getByLabel('Proven seller').check();
  await create.getByLabel('Fragile').check();
  await button('Hide form').click();
  await button('Create a piece').click();
  await expect(create.getByLabel('Craft')).toHaveValue(craft);
  await fits();
  await button('Create piece').click();
  await expect(page.getByRole('alert')).toContainText('could not reach the server');
  await button('Create piece').click();
  await expect(page.getByText(/is created, in draft/)).toBeVisible();
  await expect(where).toHaveValue('village_held');
  await expect(show.getByLabel('Artisan')).toHaveValue(artisan);
  expect(creates).toHaveLength(2);
  expect(creates[0]).toEqual(creates[1]);
  expect(creates[1]).toMatchObject({
    artisan,
    craft,
    stockPosture: 'hub_held',
    holdRules: ['fragile', 'proven_seller'],
    dimensionsMm: { length: 100, width: 10, height: 3 },
    weightG: null,
  });
  active = false;
  await page.evaluate((k) => {
    localStorage.setItem(k, 'invalid');
  }, pending);
  await load();
  await expect(button('Ask another founder to approve version 1')).toBeVisible();
  await expect(button('Put hold rules in force')).toHaveCount(0);
  await button('Create a piece').click();
  await expect(where.locator('option[value="hub_held"]')).toBeDisabled();
  await page.evaluate(
    ([k, v]) => {
      localStorage.setItem(k, v);
    },
    [pending, id] as const,
  );
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    if (!original) throw new Error('Missing storage');
    Storage.prototype.setItem = function () {
      Object.defineProperty(Storage.prototype, 'setItem', original);
      throw new DOMException('Synthetic quota', 'QuotaExceededError');
    };
  });
  await page.getByLabel('Why version 1 now').fill('Synthetic request');
  await button('Ask another founder to approve version 1').click();
  await expect(page.getByRole('alert')).toContainText('could not update the saved request');
  await expect(button('Put hold rules in force')).toBeVisible();
  await expect(button('Ask another founder to approve version 1')).toHaveCount(0);
  expect(requests).toEqual([{ justification: 'Synthetic request' }]);
  await load();
  await expect(button('Put hold rules in force')).toBeVisible();
  full = false;
  await load();
  await expect(page.getByText(/^No hold rules/)).toBeVisible();
  await expect(button('Put hold rules in force')).toHaveCount(0);
  await expect(button('Ask another founder to approve version 1')).toHaveCount(0);
  await expect(button('Create a piece')).toHaveCount(0);
  await lookup(artisan);
  await open(1).click();
  await expect(page.getByText(/^Tag 3 put on/)).toBeVisible();
  await expect(page.getByText('Reprint the tag')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
