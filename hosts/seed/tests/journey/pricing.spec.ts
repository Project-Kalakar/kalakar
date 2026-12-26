/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// All identities, tickets and payouts are isolated transport fixtures.
// The band endpoints and floor use the DM-18 pricing example.
const author = 'user_' + '2'.repeat(26),
  reviewer = 'user_' + '3'.repeat(26);
const craft = 'craft_' + '1'.repeat(26),
  hidden = 'craft_' + '2'.repeat(26);
const id = (n: number) => '01920000-0000-7000-8000-' + String(n).padStart(12, '0');
const permission = 'engine.rule_version.approve';
const requestedAt = '2026-10-03T11:30:00.000Z',
  expiresAt = '2099-01-01T10:00:00.000Z';
const subjectRef = 'pricing.bands@3:' + 'a'.repeat(64),
  requestId = id(4);
const justification = 'Synthetic reclassification for review';
const request = {
  requestId,
  subjectRef,
  permission,
  requestedBy: author,
  requestedAt,
  expiresAt,
  justification,
};
const active = {
  ruleVersionId: id(2),
  versionNo: 2,
  since: requestedAt,
  bands: [
    { class: 'embroidery_painting', basis: 'artisan_payout', minBp: 20000, maxBp: 25000 },
    { class: 'jewellery', basis: 'artisan_payout', minBp: 20000, maxBp: 24000 },
    { class: 'heritage_textiles', basis: 'artisan_payout', minBp: 17000, maxBp: 20000 },
    { class: 'metal_wood_pottery', basis: 'artisan_payout', minBp: 16000, maxBp: 18000 },
    { class: 'gourmet', basis: 'unit_cost', minBp: 18000, maxBp: 22000 },
    { class: 'gift_hampers', basis: 'blended_component_cost', minBp: 22000, maxBp: 28000 },
  ],
  floorMinor: '80000',
  craftBand: { [craft]: 'jewellery', [hidden]: 'gourmet' },
};
const row = {
  ...active,
  status: 'active',
  until: null,
  writtenAt: requestedAt,
  writtenBy: author,
  subjectRef: null,
  currentBase: false,
};
const previous = {
  ...row,
  versionNo: 1,
  ruleVersionId: id(1),
  status: 'superseded',
  since: '2026-08-01T10:00:00.000Z',
  until: requestedAt,
  craftBand: {},
};
const changed = { [craft]: 'heritage_textiles', [hidden]: 'gourmet' };

for (const width of [390, 1440]) {
  test(
    'Pricing history, exact map review and single-piece range at ' + String(width),
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: 900 });
      let reading = false,
        wrong = false,
        stale = false,
        readonly = false,
        canClassify = true;
      let draft = '',
        state = 'pending',
        badTicket = false,
        expired = false,
        differentAuthor = false;
      const commands: unknown[] = [],
        unexpected: string[] = [];
      let quotes = 0;
      await page.route('**/api/admin/**', async (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname.slice('/api/admin'.length);
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === '/session')
          return reply({
            userRef: reading ? reviewer : author,
            isSynthetic: true,
            elevatedUntil: null,
            sessionExpiresAt: expiresAt,
            mayApprove: true,
            permissions: canClassify
              ? ['piece.view', 'catalogue.view', permission]
              : ['piece.view'],
          });
        if (path === '/overview') return reply({ at: requestedAt, synthetic: true });
        if (path === '/approvals/mine')
          return reply(
            reading || !draft
              ? []
              : [
                  {
                    ...request,
                    expiresAt: expired ? '2001-01-01T00:00:00.000Z' : expiresAt,
                    state,
                    subjectRef: badTicket ? 'pricing.bands@3:' + 'b'.repeat(64) : subjectRef,
                  },
                ],
          );
        if (path === '/approvals/inbox')
          return reply(reading && state === 'pending' ? [request] : []);
        if (path === '/catalogue/crafts' && canClassify)
          return reply([
            { craft, slug: 'sample', name: 'Sample craft', version: 1, createdAt: requestedAt },
          ]);
        if (path === '/pricing/bands') return reply({ inForce: active, drafts: [] });
        if (path === '/pricing/versions') {
          const { before, version } = req.postDataJSON() as { before?: number; version?: number };
          if ((before !== undefined && before !== 2) || (reading && version !== 3))
            unexpected.push(path);
          const proposal = {
            ...row,
            versionNo: 3,
            ruleVersionId: draft,
            writtenBy: differentAuthor ? reviewer : author,
            since: null,
            status: 'draft',
            craftBand: changed,
            subjectRef: wrong ? 'pricing.bands@3:' + 'f'.repeat(64) : subjectRef,
            currentBase: !stale,
          };
          const items = before
            ? [previous]
            : version
              ? [proposal]
              : draft
                ? [proposal, row]
                : [row];
          return reply({ items, next: before || version ? null : 2, sampleReadOnly: readonly });
        }
        if (path === '/pricing/quote') {
          quotes++;
          const input = req.postDataJSON() as { craft: string; payoutMinor: string };
          if (
            input.craft !== craft ||
            !['35000', '30000', '50000', '40000', '45000'].includes(input.payoutMinor)
          )
            unexpected.push(path);
          const value = Number(input.payoutMinor);
          return reply({
            ruleVersionId: value === 50000 ? id(1) : id(2),
            versionNo: 2,
            class: 'jewellery',
            minMinor: String(value * 2),
            maxMinor: String((value * 24) / 10),
            floorMinor: '80000',
            belowFloor: value === 30000,
          });
        }
        if (path === '/pricing/bands/write') {
          const data = req.postDataJSON() as { draft: string };
          commands.push(data);
          draft = data.draft;
          return reply({ requestId, expiresAt });
        }
        if (path === '/approvals/decide' || path === '/pricing/bands/activate') {
          commands.push(req.postDataJSON());
          state = path.endsWith('/decide') ? 'approved' : 'used';
          return route.fulfill({ status: 204 });
        }
        unexpected.push(path);
        return route.fulfill({ status: 404 });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const go = async (name = 'Pricing') => {
        await page.goto('/');
        if (width === 390) await button('Menu').click();
        await button(name).click();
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
      await go();
      await expect(page.getByText('₹800 minimum')).toBeVisible();
      await expect(page.getByRole('row', { name: /Jewellery/ })).toContainText('×2 to ×2.4');
      await button('Older versions').click();
      await expect(page.getByRole('heading', { name: 'Bands in version 1' })).toBeVisible();
      await expect(button('Start a draft')).toHaveCount(0);
      await button('Newest versions').click();
      const payout = page.getByLabel('Maker payout (₹)');
      const quote = async (value: string) => {
        await payout.fill(value);
        await button('Show the range').click();
      };
      await quote('0.001');
      await expect(page.getByText(/Enter a positive payout/)).toBeVisible();
      expect(quotes).toBe(0);
      await quote('300');
      await expect(page.getByText(/Bundle only. The range ends at ₹720/)).toBeVisible();
      await quote('500');
      await expect(page.getByText(/The active version changed/)).toBeVisible();
      await quote('400');
      await expect(page.getByText('₹800 to ₹960 for a single piece.')).toBeVisible();
      await quote('450');
      await expect(page.getByText('₹900 to ₹1,080 for a single piece.')).toBeVisible();
      await quote('350');
      await expect(page.getByText('₹800 to ₹840 for a single piece.')).toBeVisible();
      await button('Start a draft').click();
      await page.getByLabel('Reason for the change').fill(justification);
      await button('Request approval').click();
      await expect(page.getByText('Change at least one craft class.')).toBeVisible();
      await page.getByRole('combobox', { name: 'Sample craft' }).selectOption('heritage_textiles');
      await shot('pricing');
      await button('Request approval').click();
      await expect(page.getByText(/Map sent for approval/)).toBeVisible();
      expect(commands).toEqual([{ draft, basedOn: id(2), craftBand: changed, justification }]);
      const choose = () => page.getByRole('button', { name: /Version 3/ }).click();
      await choose();
      await expect(page.getByText(/Pending ·/)).toBeVisible();
      const activate = button('Activate approved map');
      await expect(activate).toHaveCount(0);
      reading = true;
      wrong = true;
      await go('Approvals');
      await button('Review pricing map').click();
      await expect(page.getByText(/no longer matches/)).toBeVisible();
      await expect(button('Approve pricing map')).toHaveCount(0);
      await expect(button('Approve')).toHaveCount(0);
      await expect(button('Reject')).toBeVisible();
      wrong = false;
      for (const mismatch of ['author', 'stale', 'sample']) {
        differentAuthor = mismatch === 'author';
        stale = mismatch === 'stale';
        readonly = mismatch === 'sample';
        await go('Approvals');
        await button('Review pricing map').click();
        await expect(page.getByText(/no longer matches/)).toBeVisible();
        await expect(button('Approve pricing map')).toHaveCount(0);
      }
      readonly = false;
      await go('Approvals');
      await button('Review pricing map').click();
      await expect(page.getByText('From Jewellery to', { exact: true })).toBeVisible();
      const named = page.getByRole('term').filter({ hasText: craft });
      await expect(named).toBeVisible();
      await expect(named).toHaveText(new RegExp('^Sample craft\\s*' + craft + '$'));
      await shot('pricing-review');
      await button('Approve pricing map').click();
      await expect(page.getByText('Approval recorded.')).toBeVisible();
      expect(commands[1]).toEqual({ requestId, decision: 'approved' });
      reading = false;
      badTicket = true;
      await go();
      await choose();
      await expect(page.getByText(/No matching request/)).toBeVisible();
      await expect(activate).toHaveCount(0);
      badTicket = false;
      expired = true;
      await go();
      await choose();
      await expect(page.getByText(/Expired ·/)).toBeVisible();
      await expect(activate).toHaveCount(0);
      expired = false;
      stale = true;
      await go();
      await choose();
      await expect(page.getByText(/predates the current map/)).toBeVisible();
      await expect(activate).toHaveCount(0);
      stale = false;
      readonly = true;
      await go();
      await choose();
      await expect(page.getByText(/can read prices only/)).toBeVisible();
      await expect(activate).toHaveCount(0);
      await expect(button('Start a draft')).toHaveCount(0);
      readonly = false;
      await go();
      await choose();
      await activate.click();
      expect(commands).toHaveLength(2);
      await page.getByLabel(/Put the approved map/).check();
      await activate.click();
      await expect(page.getByText('Approved map put in force.')).toBeVisible();
      expect(commands[2]).toEqual({ draft, approvalId: requestId });
      canClassify = false;
      await go();
      await expect(page.getByRole('heading', { name: 'Bands in version 2' })).toBeVisible();
      await expect(button('Show the range')).toHaveCount(0);
      await expect(button('Start a draft')).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
}
