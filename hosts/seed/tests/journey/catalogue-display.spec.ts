/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

const at = '2026-12-25T08:00:00.000Z';
const actor = 'user_' + '1'.repeat(26);
const craft = 'craft_' + '2'.repeat(26);
const category = '019b1000-0000-7000-8000-000000000001';
const collection = 'coll_' + '1'.repeat(26);
const one = 'listing_' + '1'.repeat(26);
const two = 'listing_' + '2'.repeat(26);
const listings = [one, two].map((listing, index) => ({
  listing,
  version: 1,
  craft,
  category,
  piece: 'piece_' + String(index + 1).repeat(26),
  artisan: 'artisan_' + '3'.repeat(26),
  kind: 'unique',
  status: 'draft',
  slug: null,
  publishedAt: null,
  unpublishReasonCode: null,
  reviewReasonCode: null,
}));
const entry = (kind: string, subject: string, slug: string | null, title: string) => ({
  kind,
  subject,
  slug,
  published: { title, version: 1 },
  draft: null,
  addresses: slug ? [{ slug, issuedAt: at }] : [],
});
const book = [
  {
    ...entry('craft', craft, 'synthetic-weave', 'Sample weave'),
    draft: { title: 'Sample revised', version: 2 },
    addresses: [
      { slug: 'synthetic-weave', issuedAt: at },
      { slug: 'early-sample', issuedAt: at },
    ],
  },
  entry('category', category, 'synthetic-category', 'Sample category'),
  entry('collection', collection, null, 'Sample collection'),
  entry('listing', one, null, 'Sample listing one'),
  entry('listing', two, null, 'Sample listing two'),
];

for (const width of [390, 1440]) {
  test(
    'catalogue editing, redirects, refusal and order at ' + String(width),
    async ({ page }, info) => {
      const unexpected: string[] = [];
      const saved: unknown[] = [];
      const orders: unknown[] = [];
      const publications: unknown[] = [];
      let editable = true;
      const en = {
        kind: 'craft',
        subject: craft,
        locale: 'en-IN',
        state: 'published',
        fields: { name: 'Sample weave', summary: 'Synthetic story', care_md: 'Sample care' },
        version: 1,
        updatedAt: at,
      };
      let draft = {
        ...en,
        state: 'draft',
        fields: { name: 'Sample revised', summary: 'Sample revision', care_md: 'Keep these words' },
        version: 2,
      };
      const hi = { ...en, locale: 'hi-IN', fields: { name: 'नमूना', summary: 'विवरण' } };
      let items = [one, two];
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
            permissions: editable
              ? [
                  'catalogue.view',
                  'provenance.view',
                  'catalogue.edit',
                  'catalogue.publish',
                  'catalogue.content.edit',
                  'catalogue.translation.edit',
                  'catalogue.content.publish',
                  'catalogue.craft.manage',
                ]
              : ['catalogue.view'],
          });
        if (path === '/provenance/gi/registrations' && editable) {
          const reg = {
            registration: '019b1000-0000-7000-8000-000000000001',
            registrationNumber: 'SYNTH-001',
            applicationNumber: 'TEST-001',
            giName: 'Sample weaving (synthetic)',
            giClass: 24,
            goodsDescription: 'Sample woven goods',
            protectedScope:
              'A synthetic registration with a longer description for testing the table.',
            registeredProprietor: 'Sample makers’ association',
            territory: 'Sample district',
            journalNumber: 'SYNTH-J',
            craft,
            status: 'registered',
            registeredOn: '2020-01-01',
            validUntil: '2099-01-01',
          };
          return reply([
            reg,
            {
              ...reg,
              registration: '019b1000-0000-7000-8000-000000000002',
              craft: 'craft_' + '7'.repeat(26),
              giName: 'Other sample',
              registrationNumber: 'SYNTH-002',
            },
          ]);
        }
        if (path === '/overview') return reply({ at, synthetic: true });
        if (path === '/catalogue/crafts')
          return reply([
            { craft, name: 'Sample weave', slug: 'synthetic-weave', version: 4, createdAt: at },
          ]);
        if (path === '/catalogue/categories')
          return reply([
            {
              category,
              slug: 'synthetic-category',
              name: 'Sample category',
              status: 'active',
              retiredReasonCode: null,
            },
          ]);
        if (path === '/catalogue/listings') return reply(listings);
        if (path === '/catalogue/collections')
          return reply([
            {
              collection,
              slug: null,
              status: 'draft',
              listings: items,
              version: 1 + orders.length,
            },
          ]);
        if (path === '/catalogue/directory') return reply(book);
        if (path === '/catalogue/codes')
          return reply({ listing: [], collection: [], category: [], synthetic: true });
        if (path === '/catalogue/texts')
          return reply(request.postData()?.includes(craft) ? [en, draft, hi] : []);
        if (path === '/catalogue/texts/save' && editable) {
          saved.push(request.postDataJSON());
          draft = {
            ...draft,
            fields: { ...draft.fields, summary: 'Sample changed' },
            version: draft.version + 1,
          };
          return reply(draft);
        }
        if (path === '/catalogue/listings/publish' && editable) {
          publications.push(request.postDataJSON());
          return route.fulfill({
            status: 422,
            json: {
              title: 'The catalogue refused this under its rule listing_slug_format',
              code: 'CATALOGUE.REFUSED',
              status: 422,
            },
          });
        }
        if (path === '/catalogue/collections/listings' && editable) {
          orders.push(request.postDataJSON());
          items = [two, one];
          return reply({ collection, slug: null, status: 'draft', listings: items, version: 2 });
        }
        unexpected.push(path);
        return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const open = async () => {
        await page.goto('/');
        if (width === 390) await button('Menu').click();
        await button('Catalogue').click();
      };
      const tab = (name: string) => page.getByRole('tab', { name: new RegExp(name) });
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
      await expect(page.getByText('v2 draft')).toBeVisible();
      const crafts = page.getByRole('list', { name: 'Crafts' });
      await expect(crafts).toContainText('SYNTH-001');
      await expect(crafts).not.toContainText('SYNTH-002');
      await shot('crafts');
      await tab('Crafts').press('End');
      await expect(tab('Web addresses')).toBeFocused();
      await tab('Web addresses').press('ArrowRight');
      await expect(tab('Crafts')).toBeFocused();
      await button('Edit').click();
      const form = page.getByRole('form', { name: 'Save words of ' + craft });
      await expect(form.getByLabel('Name', { exact: true })).toHaveValue('Sample revised');
      const registered = page.getByRole('region', { name: 'GI registrations for this craft' });
      await expect(registered).toContainText('SYNTH-001');
      await expect(registered).not.toContainText('Other sample');
      await form.getByLabel('Summary').fill('Sample changed');
      await page.getByLabel('Language', { exact: true }).selectOption('hi-IN');
      await expect(form.getByLabel('Name', { exact: true })).toHaveValue('नमूना');
      await expect(form.getByLabel('Care', { exact: true })).toHaveValue('');
      await page.getByLabel('Language', { exact: true }).selectOption('en-IN');
      await expect(form.getByLabel('Summary')).toHaveValue('Sample changed');
      await expect(button('Publish the draft')).toBeDisabled();
      await button('Save draft').click();
      await expect(button('Publish the draft')).toBeEnabled();
      expect(saved).toEqual([
        {
          kind: 'craft',
          subject: craft,
          locale: 'en-IN',
          fields: {
            name: 'Sample revised',
            summary: 'Sample changed',
            care_md: 'Keep these words',
          },
        },
      ]);
      await tab('Web addresses').click();
      const old = page.getByRole('listitem').filter({ hasText: '/crafts/early-sample' });
      await expect(old.getByText('redirect', { exact: true })).toBeVisible();
      await expect(old.getByText('/crafts/synthetic-weave', { exact: true })).toBeVisible();
      await tab('Listings').click();
      await button('Edit').first().click();
      const publish = page.getByRole('form', { name: 'Publish ' + one });
      await publish.getByLabel('Page address').fill('synthetic-piece');
      await publish.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(page.getByText(/listing_slug_format/)).toBeVisible();
      expect(publications).toEqual([{ listing: one, slug: 'synthetic-piece' }]);
      await shot('refusal');
      await tab('Collections').click();
      await button('Edit').click();
      const order = page.getByRole('form', { name: 'Order ' + collection });
      await button('Remove').first().click();
      await expect(order.getByRole('listitem')).toHaveCount(1);
      await expect(order.getByRole('listitem').first()).toContainText('Sample listing two');
      await page.getByLabel('Add a listing').selectOption(one);
      await expect(order.getByRole('listitem').first()).toContainText('Sample listing two');
      await button('Move up').last().click();
      await expect(order.getByRole('listitem').first()).toContainText('Sample listing one');
      await button('Move down').first().click();
      await button('Save order').click();
      await expect.poll(() => orders.length).toBe(1);
      expect(orders).toEqual([{ collection, listings: [two, one] }]);
      editable = false;
      await open();
      await expect(crafts).not.toContainText('SYNTH-001');
      await button('View').click();
      await expect(form.getByLabel('Name', { exact: true })).toHaveJSProperty('readOnly', true);
      for (const action of ['Edit', 'Create craft', 'Save draft', 'Publish the draft'])
        await expect(button(action)).toHaveCount(0);
      await expect(page.getByText('Change web address')).toHaveCount(0);
      await expect(registered).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
}
