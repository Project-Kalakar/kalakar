/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Synthetic register, prices, identifiers, tax and dates. No live documents.
const actor = 'user_' + '2'.repeat(26);
const piece = 'piece_' + '1'.repeat(26);
const order = 'order_' + '2'.repeat(26);
const company = {
  kind: 'corporate',
  order: 'corpord_' + '3'.repeat(26),
  gstin: '99ABCDE1234Z9ZZ',
  poReference: 'SAMPLE-PO',
};
const uuid = (n: number) => '01920000-0000-7000-8000-' + String(n).padStart(12, '0');
const issuedAt = '2027-03-31T18:29:59.000Z';
const line = {
  piece,
  description: 'Sample bowl',
  hsn: '9999',
  quantity: 1,
  grossMinor: '10501',
  netMinor: '10001',
  taxMinor: '500',
};
function record(n: number) {
  return {
    invoice: uuid(n),
    number: 'KLK/B2C/26-27/' + String(n),
    series: 'B2C',
    financialYear: '26-27',
    serial: String(n),
    buyer: { kind: 'consumer', order },
    placeOfSupply: '99',
    grossMinor: line.grossMinor,
    netMinor: line.netMinor,
    taxMinor: line.taxMinor,
    rateBp: 500,
    lines: [line],
    creditedBy: null,
    reverses: null,
    issuedAt,
  };
}
const reversal = {
  ...record(202),
  number: 'KLK/CN/26-27/1',
  series: 'CN_B2C',
  serial: '1',
  reverses: uuid(101),
  grossMinor: '-10501',
  taxMinor: '-500',
  netMinor: '-10001',
  lines: [{ ...line, grossMinor: '-10501', taxMinor: '-500', netMinor: '-10001' }],
};
const corporate = {
  ...record(301),
  number: 'KLK/B2B/26-27/1',
  series: 'B2B',
  serial: '1',
  buyer: company,
};
const refusal = (title: string) => ({ status: 503, json: { status: 503, title } });

for (const width of [390, 1440]) {
  test(
    'invoice register, exact paise and credit notes at ' + String(width),
    async ({ page }, info) => {
      let mayIssue = true;
      let mayCredit = true;
      let rates = false;
      let paged = false;
      let afterWrite = false;
      let credited = false;
      const reads: unknown[] = [];
      const issues: unknown[] = [];
      const credits: unknown[] = [];
      const unexpected: string[] = [];
      await page.setViewportSize({ width, height: 900 });
      await page.clock.setFixedTime(new Date(issuedAt));
      await page.route('**/api/admin/**', async (route) => {
        const request = route.request();
        const path = new URL(request.url()).pathname.slice('/api/admin'.length);
        const reply = (json: unknown) => route.fulfill({ json });
        if (path === '/session')
          return reply({
            userRef: actor,
            isSynthetic: true,
            elevatedUntil: null,
            sessionExpiresAt: '2099-01-01T00:00:00.000Z',
            mayApprove: false,
            permissions: [
              'order.invoice.view',
              ...(mayIssue ? ['order.invoice.issue'] : []),
              ...(mayCredit ? ['order.invoice.credit'] : []),
            ],
          });
        if (path === '/overview') return reply({ at: issuedAt, synthetic: true });
        if (path === '/invoices/rates')
          return reply(
            rates
              ? [
                  {
                    hsn: '9999',
                    description: 'Synthetic sample',
                    rateBp: 500,
                    confirmedByCa: true,
                  },
                  {
                    hsn: '8888',
                    description: 'Synthetic pending sample',
                    rateBp: 125,
                    confirmedByCa: false,
                  },
                ]
              : [],
          );
        if (path === '/invoices/list') {
          const data = request.postDataJSON() as {
            series: string;
            financialYear: string;
            below: string | null;
          };
          reads.push(data);
          if (afterWrite) {
            afterWrite = false;
            return route.fulfill(refusal('Synthetic register unavailable'));
          }
          if (!rates || data.financialYear !== '26-27') return reply([]);
          if (data.series === 'CN_B2C') return reply(credited ? [reversal] : []);
          if (data.series === 'B2B') return reply(issues.length > 1 ? [corporate] : []);
          if (data.series === 'CN_B2B') return reply([]);
          if (data.below === null)
            return reply(
              Array.from({ length: 100 }, (_, i) => ({
                ...record(101 - i),
                creditedBy: i === 1 || (i === 0 && credited) ? uuid(202) : null,
              })),
            );
          if (data.below === '2') {
            if (!paged) {
              paged = true;
              return route.fulfill(refusal('Synthetic earlier page unavailable'));
            }
            return reply([record(1)]);
          }
        }
        if (path === '/invoices/credit' && mayCredit) {
          credits.push(request.postDataJSON());
          if (credits.length === 1) return route.fulfill(refusal('Synthetic credit interrupted'));
          credited = true;
          afterWrite = true;
          return reply(reversal);
        }
        if (path === '/invoices/issue' && mayIssue) {
          issues.push(request.postDataJSON());
          if (issues.length === 1) return route.fulfill(refusal('Synthetic issue interrupted'));
          return reply(corporate);
        }
        unexpected.push(path);
        return route.fulfill({ status: 403, json: { status: 403, title: 'Synthetic refusal' } });
      });
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      const open = async () => {
        await page.goto('/');
        if (width === 390) await button('Menu').click();
        await button('Invoices').click();
      };
      const year = page.getByLabel('Financial year', { exact: true });
      const series = page.getByLabel('Series', { exact: true });
      const show = button('Show register');
      const register = page.getByRole('list', { name: 'Registered documents' });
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
      await expect(page.getByText('Rates pending')).toBeVisible();
      await expect(year).toHaveValue('26-27');
      await shot('pending');
      await year.clear();
      await year.pressSequentially('26-28');
      await show.click();
      await expect(page.getByText(/Enter consecutive years/)).toBeVisible();
      expect(reads).toEqual([{ series: 'B2C', financialYear: '26-27', below: null }]);
      await year.clear();
      await year.pressSequentially('26-27');
      rates = true;
      await show.click();
      const rows = register.locator(':scope > li');
      await expect(rows).toHaveCount(100);
      const tax = page.getByLabel('GST rates in force');
      await expect(tax).toContainText('5.00%');
      await expect(tax).toContainText('1.25%');
      await expect(
        tax
          .getByRole('listitem')
          .filter({ hasText: '9999' })
          .getByText('Confirmed by the accountant', { exact: true }),
      ).toBeVisible();
      await expect(tax.getByRole('listitem').filter({ hasText: '8888' })).toContainText(
        'Not confirmed by the accountant',
      );
      await expect(tax.getByText('Not confirmed by the accountant', { exact: true })).toBeVisible();
      const load = button('Earlier invoices');
      // Changing the selection must not relabel a loaded page or change its cursor.
      await series.selectOption('CN_B2B');
      await year.fill('28-29');
      await expect(
        page.getByRole('heading', { name: 'Invoices to consumers · 26-27' }),
      ).toBeVisible();
      await load.click();
      await expect.poll(() => reads.length).toBe(3);
      expect(reads.at(-1)).toEqual({ series: 'B2C', financialYear: '26-27', below: '2' });
      await expect(page.getByText('Synthetic earlier page unavailable')).toBeVisible();
      await expect(rows).toHaveCount(100);
      await load.click();
      await expect(rows).toHaveCount(101);
      await expect(load).toHaveCount(0);
      await expect(rows.last()).toContainText('KLK/B2C/26-27/1');
      expect(reads.slice(-2)).toEqual(
        Array.from({ length: 2 }, () => ({ series: 'B2C', financialYear: '26-27', below: '2' })),
      );
      await rows.nth(1).locator('summary').first().click();
      await expect(rows.nth(1)).toContainText('Credited by');
      await expect(rows.nth(1).getByText('Review a credit note')).toHaveCount(0);
      await rows.first().locator('summary').first().click();
      await rows.first().getByText('Review a credit note').click();
      const reverse = button('Issue its credit note (the whole invoice)');
      await reverse.click();
      await expect(page.getByText('Synthetic credit interrupted')).toBeVisible();
      await reverse.click();
      await expect(page.getByText(/Credit note issued · KLK/)).toBeVisible();
      await expect(page.getByText('Synthetic register unavailable')).toBeVisible();
      await expect(reverse).toHaveCount(0);
      await button('Try again').click();
      await expect(rows).toHaveCount(1);
      await expect(series).toHaveValue('CN_B2C');
      await expect(year).toHaveValue('26-27');
      expect(credits).toHaveLength(2);
      expect(credits[0]).toEqual(credits[1]);
      expect(credits[0]).toEqual({ invoice: uuid(101), creditNote: expect.any(String) });
      await rows.first().locator('summary').first().click();
      await expect(page.getByText('Review a credit note')).toHaveCount(0);
      for (const text of [piece, order, '−₹105.01', '−₹100.01', '−₹5', 'Reverses invoice'])
        await expect(register).toContainText(text);
      await shot('credited');
      await expect(button('Issue an invoice')).toHaveAttribute('aria-expanded', 'false');
      await button('Issue an invoice').click();
      await expect(page.getByText(/Credit note issued · KLK/)).toHaveCount(0);
      const form = page.getByRole('form', { name: 'Issue an invoice' });
      await form.getByLabel('For', { exact: true }).selectOption('corporate');
      await form.getByLabel('Corporate order (corpord_…)').fill(company.order);
      await form.getByLabel('Their GSTIN').fill(company.gstin);
      await form.getByLabel('Their purchase order').fill(company.poReference);
      await form.getByLabel('Place of supply (state code)').fill('99');
      await form.getByLabel('What it is').fill(line.description);
      await form.getByLabel('HSN code').fill(line.hsn);
      await form.getByLabel('Piece (piece_…), if one').fill(piece);
      const amount = form.getByLabel('Charged, tax included (₹)');
      await amount.fill('100000000000000.01');
      await button('Issue it').click();
      await expect(form.getByText(/positive amount/)).toBeVisible();
      await amount.fill('105.019');
      await expect(form.getByRole('alert')).toHaveCount(0);
      await button('Issue it').click();
      await expect(form.getByText(/positive amount/)).toBeVisible();
      expect(issues).toHaveLength(0);
      await amount.fill('105.01');
      await button('Add a line').click();
      await expect(form.getByLabel('HSN code')).toHaveCount(2);
      await shot('writing');
      await button('Remove last line').click();
      await expect(form.getByLabel('HSN code')).toHaveCount(1);
      await button('Issue it').click();
      await expect(form.getByText('Synthetic issue interrupted')).toBeVisible();
      await button('Issue it').click();
      await expect(page.getByText(/Invoice issued · KLK/)).toBeVisible();
      expect(issues).toHaveLength(2);
      expect(issues[0]).toEqual(issues[1]);
      expect(issues[0]).toEqual({
        invoice: expect.any(String),
        buyer: company,
        placeOfSupply: '99',
        lines: [
          { description: line.description, hsn: line.hsn, grossMinor: '10501', piece, quantity: 1 },
        ],
      });
      await expect(form).toBeHidden();
      await expect(series).toHaveValue('B2B');
      await rows.first().locator('summary').first().click();
      await expect(register.getByText(company.gstin)).toBeHidden();
      await register.getByText('Company references').click();
      await expect(register.getByText(company.gstin)).toBeVisible();
      await expect(register).toContainText(company.poReference);
      await shot('company');
      await button('Issue an invoice').click();
      await expect(form.getByLabel('What it is')).toHaveValue('');
      await expect(form.getByLabel('For', { exact: true })).toHaveValue('consumer');
      mayCredit = false;
      await open();
      await expect(button('Issue an invoice')).toBeVisible();
      await series.selectOption('B2B');
      await show.click();
      await rows.first().locator('summary').first().click();
      await expect(register).toContainText(company.order);
      await expect(page.getByText('Review a credit note')).toHaveCount(0);
      mayIssue = false;
      await page.clock.setFixedTime(new Date('2027-03-31T18:30:00.000Z'));
      await open();
      await expect(year).toHaveValue('27-28');
      await expect(page.getByText('None in this series and year.')).toBeVisible();
      await expect(button('Issue an invoice')).toHaveCount(0);
      await series.selectOption('B2B');
      await year.fill('26-27');
      await show.click();
      await rows.first().locator('summary').first().click();
      await expect(register).toContainText(company.order);
      await expect(page.getByText('Review a credit note')).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
}
