/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

test('switching clusters drops old applications, contacts and decisions before the next read at 390 and 1440', async ({
  page,
}, info) => {
  const id = (n: number) => '019b1000-0000-7000-8000-00000000000' + String(n);
  const current = '2026-12-24T00:00:00.000Z';
  await page.clock.install({ time: new Date(Date.parse(current) - 60000) });
  await page.clock.pauseAt(new Date(current));
  const artisan = 'artisan_' + '1'.repeat(26);
  const craft = 'craft_' + '2'.repeat(26);
  const member = {
    artisan,
    status: 'active',
    primaryCraft: craft,
    statusReasonCode: null,
    verifiedAt: current,
  };
  const applicant = (n: number) => ({
    applicantId: id(n),
    clusterId: id(1),
    craft,
    state: 'visited',
    visitedAt: current,
    registeredAt: current,
    visitedByCaller: false,
  });
  const cluster = (n: number) => ({
    id: id(n),
    code: 'SAMPLE' + String(n),
    name: 'Synthetic village ' + String(n),
    stateCode: 'HP',
    district: 'Sample',
    batchWeekday: 4,
    status: 'active',
    statusReasonCode: null,
    openedAt: '2026-12-01',
  });
  const { promise: loading, resolve: finish } = Promise.withResolvers<boolean>();
  const approve = Promise.withResolvers<boolean>();
  const reject = Promise.withResolvers<boolean>();
  const unexpected: string[] = [];
  let second = 0;
  let reads = 0;
  const pending = Promise.withResolvers<boolean>();
  let full = true;
  let record = false;
  let scanOpens = 0;
  const detailReads: string[] = [];
  const otherCraft = 'craft_' + '3'.repeat(26);
  const savedKey = 'kalakar-payout-request:' + artisan + ':' + craft;
  const proposal = {
    terms: {
      artisan,
      craft,
      rateId: id(7),
      rate: { minor: '9900', currency: 'INR' },
      traderBenchmark: null,
      agreementId: null,
      effectiveFrom: '2026-12-01',
      effectiveTo: null,
      reasonCode: 'TEST.SAMPLE',
    },
    requestId: id(8),
  };
  await page.route('**/api/admin/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (json: unknown) => route.fulfill({ json });
    if (path === '/api/admin/session')
      return reply({
        userRef: 'user_' + '0'.repeat(26),
        isSynthetic: true,
        mayApprove: false,
        elevatedUntil: null,
        sessionExpiresAt: '2099-01-01T00:00:00.000Z',
        permissions: full
          ? [
              'artisan.view',
              ...(record
                ? [
                    'artisan.agreement.manage',
                    'artisan.agreement.scan.view',
                    'artisan.consent.manage',
                    'payout.view',
                    'artisan.payout_rate.edit',
                    'artisan.status.edit',
                  ]
                : []),
              'artisan.verify',
              'artisan.reject',
              'artisan.create',
              'privacy.token.detokenize',
            ]
          : ['artisan.view'],
      });
    if (path === '/api/admin/overview') return reply({ at: current, synthetic: true });
    if (path === '/api/admin/artisans/clusters') return reply([cluster(1), cluster(2)]);
    if (path === '/api/admin/artisans/applicants') {
      const body: unknown = route.request().postDataJSON();
      if (
        typeof body === 'object' &&
        body !== null &&
        'clusterId' in body &&
        body.clusterId === id(2)
      ) {
        second++;
        await loading;
        return reply([]);
      }
      return reply([
        { ...applicant(3), visitedByCaller: true },
        applicant(4),
        { ...applicant(5), state: 'queued', visitedAt: null },
      ]);
    }
    if (full && path === '/api/admin/artisans/applicants/contact') {
      reads++;
      if (reads === 3) {
        await pending.promise;
        return reply({ fullName: 'Out of order reply', phone: null });
      }
      return reply({ fullName: 'Synthetic applicant', phone: null });
    }
    if (
      full &&
      (path === '/api/admin/artisans/applicants/approve' ||
        path === '/api/admin/artisans/applicants/reject')
    ) {
      await (path.endsWith('/approve') ? approve : reject).promise;
      return route.fulfill({ status: 403, json: { title: 'Synthetic refusal', status: 403 } });
    }
    if (path === '/api/admin/artisans/list') return reply([member]);
    if (path === '/api/admin/artisans/view')
      return reply({
        ...member,
        clusterId: id(1),
        publicProfile: { displayName: null, story: null, village: null },
      });
    if (path === '/api/admin/artisans/crafts')
      return reply(
        [craft, otherCraft].map((value) => ({
          craft: value,
          isPrimary: value === craft,
          yearsInCraft: null,
          retiredAt: null,
        })),
      );
    if (record && full) {
      detailReads.push(path);
      if (path === '/api/admin/artisans/consents') return reply([]);
      if (path === '/api/admin/artisans/agreements')
        return reply([
          {
            agreementId: id(6),
            templateVersion: 'test',
            signedForm: 'paper',
            signedAt: current,
            version: 1,
            status: 'active',
            documentHash: 'a'.repeat(64),
            locale: 'en-IN',
            copiesLeftWithArtisan: 1,
            explainedVerbally: true,
          },
          {
            agreementId: id(7),
            templateVersion: 'test',
            signedForm: 'paper',
            signedAt: current,
            version: 2,
            status: 'superseded',
            documentHash: 'b'.repeat(64),
            locale: 'en-IN',
            copiesLeftWithArtisan: 1,
            explainedVerbally: true,
          },
        ]);
      if (path === '/api/admin/artisans/agreements/scan-open') {
        scanOpens++;
        return reply({
          url: 'https://example.invalid/private-scan',
          expiresAt: '2026-12-24T00:01:00.000Z',
        });
      }
      if (path === '/api/admin/artisans/rates') return reply([]);
    }
    unexpected.push(path);
    return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
  });
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  const entry = (n: number) => page.getByRole('listitem').filter({ hasText: id(n) });
  const decide = (n: number) =>
    entry(n).getByRole('button', { name: /Approve as artisan|Reject applicant/ });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await button('Artisans').click();
  await expect(entry(3)).toContainText('You visited.');
  await expect(entry(5)).toContainText('No visit recorded');
  await expect(decide(3)).toHaveCount(0);
  await expect(decide(5)).toHaveCount(0);
  await expect(decide(4)).toHaveCount(2);
  await expect(entry(4)).toContainText(craft);
  await expect(button('Prepare this phone for visits with no signal')).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await info.attach('artisans', { body: await page.screenshot(), contentType: 'image/png' });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(button('Menu')).toBeVisible();
  const fits = async () => {
    await expect(button('Menu')).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
      .toBe(0);
  };
  await fits();
  expect(
    await page
      .getByRole('group', { name: 'Artisans views' })
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await info.attach('artisans-phone', { body: await page.screenshot(), contentType: 'image/png' });
  await button('Capture at a visit').click();
  const form = page.getByRole('form', { name: 'Capture an applicant' });
  await form.getByLabel('Full name').fill('Unsent synthetic draft');
  await button('Applicants waiting').click();
  await button('Capture at a visit').click();
  await expect(form.getByLabel('Full name')).toHaveValue('Unsent synthetic draft');
  await button('Applicants waiting').click();
  // Intercept both submissions. The server is never contacted.
  const accept = entry(4).getByRole('button', { name: 'Approve as artisan' });
  const refuse = entry(4).getByRole('button', { name: 'Reject applicant' });
  await entry(4).getByLabel('Village').fill('Synthetic village');
  await accept.click();
  await expect(accept).toBeDisabled();
  await expect(refuse).toBeDisabled();
  approve.resolve(true);
  await expect(refuse).toBeEnabled();
  await entry(4)
    .getByLabel(/Reason/)
    .fill('TEST.SYNTHETIC');
  await refuse.click();
  await expect(accept).toBeDisabled();
  await expect(refuse).toBeDisabled();
  reject.resolve(true);
  await expect(accept).toBeEnabled();
  expect(reads).toBe(0);
  await entry(4).getByRole('button', { name: 'Show name and phone' }).click();
  await expect(entry(4)).toContainText('Synthetic applicant');
  expect(reads).toBe(1);
  await entry(3).getByRole('button', { name: 'Show name and phone' }).click();
  await expect(entry(3)).toContainText('Synthetic applicant');
  await expect(entry(4)).not.toContainText('Synthetic applicant');
  await expect(entry(4).getByLabel('Village')).toHaveValue('Synthetic village');
  await entry(4).getByRole('button', { name: 'Show name and phone' }).click();
  await expect.poll(() => reads).toBe(3);
  await expect(entry(3)).not.toContainText('Synthetic applicant');
  await entry(3).getByRole('button', { name: 'Show name and phone' }).click();
  await expect(entry(3)).toContainText('Synthetic applicant');
  const arrived = page.waitForResponse((response) =>
    response.url().endsWith('/applicants/contact'),
  );
  pending.resolve(true);
  await (await arrived).finished();
  await expect(entry(4)).not.toContainText('Out of order reply');
  const select = page.getByLabel('Cluster', { exact: true });
  await select.selectOption(id(2));
  await expect.poll(() => second).toBe(1);
  await expect(page.getByText(/Synthetic applicant/)).toHaveCount(0);
  await expect(entry(4)).toHaveCount(0);
  await expect(page.getByText('Loading…')).toBeVisible();
  finish(true);
  await expect(
    page.getByText('No applicant in this cluster is waiting for a decision.'),
  ).toBeVisible();
  await button('Capture at a visit').click();
  await expect(form.getByLabel('Full name')).toHaveValue('');
  await select.selectOption(id(1));
  await expect(button('Applicants waiting')).toHaveAttribute('aria-pressed', 'true');
  await button('Verified artisans').click();
  const open = button('Open ' + artisan);
  await open.click();
  const heading = page.getByRole('heading', { name: artisan });
  await expect(heading).toBeFocused();
  await expect(open).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('heading', { name: 'Crafts' })).toBeVisible();
  await fits();
  await button('Close artisan').click();
  await expect(open).toBeFocused();
  await expect(heading).toHaveCount(0);
  await open.click();
  await select.selectOption(id(2));
  await expect(heading).toHaveCount(0);
  await select.selectOption(id(1));
  await button('Verified artisans').click();
  await expect(open).toHaveAttribute('aria-expanded', 'false');
  record = true;
  await page.setViewportSize({ width: 1440, height: 900 });
  const openRecord = async () => {
    await page.reload();
    await button('Artisans').click();
    await button('Verified artisans').click();
    await open.click();
    await expect(heading).toBeFocused();
  };
  await openRecord();
  const story = page.getByLabel('Story', { exact: true });
  await expect(story).toBeVisible();
  await expect(button('Public profile')).toHaveAttribute('aria-pressed', 'true');
  expect(detailReads).toEqual([]);
  await heading.evaluate((node) => {
    node.scrollIntoView({ block: 'center' });
  });
  await info.attach('artisan-record', { body: await page.screenshot(), contentType: 'image/png' });
  await story.fill('A synthetic story');
  await button('Consents').click();
  await expect(page.getByText('No consent has been recorded.')).toBeVisible();
  await button('Public profile').click();
  await expect(story).toHaveValue('A synthetic story');
  await page.setViewportSize({ width: 390, height: 844 });
  await fits();
  await button('Agreements').click();
  const show = button('Open scan of version 1');
  await show.click();
  const scan = page.getByRole('link', { name: /Scan of version/ });
  await expect(scan).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(scan).toHaveAttribute('href', 'https://example.invalid/private-scan');
  await button('Open scan of version 2').click();
  await expect(page.getByRole('link', { name: /Scan of version 2/ })).toBeVisible();
  await expect(show).toBeVisible();
  await button('Crafts').click();
  await expect(page.locator('a[href*="private-scan"]')).toHaveCount(0);
  await button('Agreements').click();
  await show.click();
  await expect(scan).toBeVisible();
  await page.clock.fastForward(59999);
  await expect(scan).toBeVisible();
  await page.clock.fastForward(1);
  await expect(scan).toHaveCount(0);
  await show.click();
  await expect(page.getByRole('alert')).toContainText('already expired');
  expect(scanOpens).toBe(4);
  await fits();
  const apply = button('Record approved change');
  const rates = async () => {
    await button('Payout rates').click();
    await expect(page.getByText('No rate has been agreed for this craft.')).toBeVisible();
    await fits();
  };
  for (const value of [
    '{',
    JSON.stringify({ ...proposal, requestId: 'invalid' }),
    JSON.stringify({ ...proposal, terms: { ...proposal.terms, craft: otherCraft } }),
    JSON.stringify({
      ...proposal,
      terms: { ...proposal.terms, artisan: 'artisan_' + '3'.repeat(26) },
    }),
    JSON.stringify(proposal),
  ]) {
    await page.evaluate(
      ([key, text]) => {
        localStorage.setItem(key, text);
      },
      [savedKey, value] as const,
    );
    await page.setViewportSize({ width: 1440, height: 900 });
    await openRecord();
    await page.setViewportSize({ width: 390, height: 844 });
    await rates();
    await expect(apply).toHaveCount(value === JSON.stringify(proposal) ? 1 : 0);
  }
  await expect(page.getByText(/₹99 from/)).toBeVisible();
  await button('Forget this change').click();
  await expect(apply).toHaveCount(0);
  expect(await page.evaluate((key) => localStorage.getItem(key), savedKey)).toBeNull();
  full = false;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();
  await button('Artisans').click();
  await expect(entry(4)).toBeVisible();
  await expect(decide(4)).toHaveCount(0);
  for (const label of [
    'Show name and phone',
    'Capture at a visit',
    'Prepare this phone for visits with no signal',
  ])
    await expect(button(label)).toHaveCount(0);
  await button('Verified artisans').click();
  await open.click();
  await expect(page.getByRole('heading', { name: 'Crafts' })).toBeVisible();
  for (const label of [
    'Public profile',
    'Consents',
    'Agreements',
    'Payout rates',
    'Save craft',
    'Show name and phone',
  ])
    await expect(button(label)).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
