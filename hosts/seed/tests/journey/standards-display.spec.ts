/// <reference lib="dom" />
import { expect, test } from '@playwright/test';
test.use({ serviceWorkers: 'block' });

// Only browser fixtures. No change to a real standard, approval or account.
const user = 'user_' + '1'.repeat(26);
const other = 'user_' + '2'.repeat(26);
const at = '2026-12-25T04:00:00.000Z';
const future = '2099-01-01T00:00:00.000Z';
const old = '2001-01-01T00:00:00.000Z';
const rule = 'engine.rule_version.approve';
const uuid = (n: number) => '01920000-0000-7000-8000-' + String(n).padStart(12, '0');
const directory = Array.from({ length: 201 }, (_, i) => ({
  craft: 'craft_' + String(i + 1).padStart(26, '0'),
  name: 'Sample craft ' + String(i + 1),
  slug: 'sample-' + String(i + 1),
  version: 1,
  createdAt: at,
}));
const last = directory[200]?.craft ?? '';
const checklist = {
  items: [{ item: 'sample_rim', label: 'Sample rim' }],
  findings: [
    { code: 'QC.SAMPLE_CHIP', severity: 'major', label: 'Sample chip', everyCraft: false },
  ],
};
const layer = { layers: 1, cornerBlocks: false, voidFill: true };
const packing = {
  robust: layer,
  moderate: { ...layer, layers: 2 },
  fragile: { ...layer, layers: 3, cornerBlocks: true },
  very_fragile: { layers: 4, cornerBlocks: true, voidFill: false },
};
const subject = (v: number) => 'packing.spec@' + String(v) + ':' + 'a'.repeat(64);
const draft = (v: number) => ({
  draft: uuid(v),
  subjectRef: subject(v),
  kind: 'packing_spec',
  craft: null,
  body: packing,
  versionNo: v,
  writtenAt: at,
  writtenBy: user,
});
const qc = {
  ...draft(10),
  subjectRef: 'qc.checklist.' + last + '@10:' + 'b'.repeat(64),
  writtenBy: other,
  kind: 'checklist',
  craft: last,
  body: checklist,
};
const ticket = (v: number) => ({
  requestId: uuid(100 + v),
  permission: rule,
  subjectRef: subject(v),
  justification: 'Synthetic draft for browser checks',
  requestedBy: user,
  requestedAt: at,
  expiresAt: future,
  state: 'approved',
});

for (const width of [390, 1440]) {
  test('hub standards and approval evidence at ' + String(width), async ({ page }, info) => {
    let catalogue = true;
    let mayWrite = true;
    let initial = true;
    let broken = false;
    const batches: string[][] = [];
    const unexpected: string[] = [];
    const starts: unknown[] = [];
    const activations: unknown[] = [];
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/admin/**', async (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname.slice('/api/admin'.length);
      const reply = (json: unknown) => route.fulfill({ json });
      if (path === '/session')
        return reply({
          userRef: user,
          isSynthetic: true,
          elevatedUntil: null,
          sessionExpiresAt: future,
          mayApprove: true,
          permissions: [
            'hub.view',
            ...(catalogue ? ['catalogue.view'] : []),
            ...(mayWrite ? [rule] : ['system.super_admin.grant']),
          ],
        });
      if (path === '/overview') return reply({ at, synthetic: true });
      if (path === '/catalogue/crafts' && catalogue) return reply(directory);
      if (path === '/hub/standards') {
        if (broken) {
          broken = false;
          return route.fulfill({
            status: 503,
            json: { status: 503, title: 'Synthetic standards unavailable' },
          });
        }
        const { crafts } = request.postDataJSON() as { crafts: string[] };
        batches.push(crafts);
        if (initial) return reply({ checklists: [], packingSpec: null, drafts: [] });
        return reply({
          packingSpec: { version: 'packing.spec@2', versionNo: 2, since: at, body: packing },
          checklists: crafts.includes(last)
            ? [
                {
                  craft: last,
                  body: checklist,
                  version: 'qc.checklist.' + last + '@1',
                  versionNo: 1,
                  since: at,
                },
              ]
            : [],
          drafts: [qc, ...[1, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14].map(draft)],
        });
      }
      if (path === '/approvals/mine' && mayWrite)
        return reply([
          ticket(1),
          ticket(3),
          { ...ticket(4), state: 'pending' },
          { ...ticket(5), expiresAt: old },
          { ...ticket(6), state: 'rejected' },
          { ...ticket(7), state: 'used' },
          { ...ticket(8), permission: 'system.super_admin.grant' },
          { ...ticket(9), subjectRef: subject(9) + 'changed' },
          { ...ticket(11), requestedBy: other },
          ticket(12),
          { ...ticket(12), requestId: uuid(300) },
          { ...ticket(13), state: 'pending', expiresAt: old },
          { ...ticket(10), subjectRef: qc.subjectRef },
          // Simulate both queues returning a row that belongs in the other.
          // Neither may shadow the one legitimate request for that draft.
          { ...ticket(15), subjectRef: qc.subjectRef, requestedBy: other },
        ]);
      if (path === '/approvals/inbox' && mayWrite)
        return reply([
          { ...ticket(10), subjectRef: qc.subjectRef, requestedBy: other },
          { ...ticket(16), subjectRef: subject(3) },
        ]);
      if (path === '/hub/standards/write' && mayWrite) {
        starts.push(request.postDataJSON());
        if (starts.length === 1)
          return route.fulfill({
            status: 409,
            json: { status: 409, title: 'Synthetic draft conflict' },
          });
        return reply({ requestId: uuid(200 + starts.length), expiresAt: future });
      }
      if (path === '/hub/standards/activate' && mayWrite) {
        activations.push(request.postDataJSON());
        broken = true;
        return route.fulfill({ status: 204 });
      }
      unexpected.push(path);
      return route.fulfill({ status: 403, json: { status: 403, title: 'Synthetic refusal' } });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const open = async () => {
      await page.goto('/');
      if (width === 390) await button('Menu').click();
      await button('Hub standards').click();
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
    await expect(page.getByText('No drafts to review.')).toBeVisible();
    await expect(page.getByText(/^No packing specification is in force/)).toBeVisible();
    expect(batches).toEqual([directory.slice(0, 200).map((c) => c.craft), [last]]);
    await shot('empty');
    const form = page.getByRole('form', { name: 'Write a packing specification' });
    for (const [key, spec] of Object.entries(packing)) {
      const f = key.replace('_', ' ');
      await form.getByLabel('Layers (' + f + ')').fill(String(spec.layers));
      if (spec.cornerBlocks) await form.getByLabel('Corner blocks (' + f + ')').check();
      if (spec.voidFill) await form.getByLabel('Void fill (' + f + ')').check();
    }
    const justification = 'Synthetic packing for browser checks';
    await form.getByLabel('Why this specification').fill(justification);
    await form.getByRole('button').click();
    await expect(form.getByText('Synthetic draft conflict')).toBeVisible();
    await form.getByRole('button').click();
    await expect(page.getByText(/Packing specification sent for approval/)).toBeVisible();
    expect(starts[0]).toEqual(starts[1]);
    expect(starts[1]).toEqual({
      kind: 'packing_spec',
      draft: expect.any(String),
      body: packing,
      justification,
    });
    await page.getByText('Draft a checklist', { exact: true }).click();
    const qcForm = page.getByRole('form', { name: 'Write a QC checklist' });
    await expect(qcForm.getByLabel('Craft', { exact: true })).toHaveValue('');
    await qcForm.getByLabel('Craft', { exact: true }).selectOption(last);
    const items = qcForm.getByLabel(/^What is checked/);
    const findings = qcForm.getByLabel(/^What can be found wrong/);
    await items.fill('sample_rim');
    await findings.fill('QC.SAMPLE_CHIP | other | Sample chip | this craft');
    await qcForm.getByLabel('Why this checklist').fill('Synthetic craft for browser checks');
    await qcForm.getByRole('button').click();
    await expect(qcForm.getByText(/^Write each item/)).toBeVisible();
    await items.fill('sample_rim | Sample rim');
    await qcForm.getByRole('button').click();
    await expect(qcForm.getByText(/^Write each finding/)).toBeVisible();
    await findings.fill('QC.bad | major | Sample chip | this craft');
    await qcForm.getByRole('button').click();
    await expect(qcForm.getByText(/^Enter 1 to 60/)).toBeVisible();
    const finding = 'QC.SAMPLE_CHIP | major | Sample chip | this craft';
    await findings.fill(finding + '\n' + finding);
    await qcForm.getByRole('button').click();
    await expect(qcForm.getByText(/distinct QC code/)).toBeVisible();
    await findings.fill(finding);
    await items.fill('sample_rim | Sample rim\nsample_rim | Another sample');
    await qcForm.getByRole('button').click();
    await expect(qcForm.getByText(/distinct ID/)).toBeVisible();
    await items.fill('sample_rim | Sample rim');
    await expect(qcForm.getByRole('alert')).toHaveCount(0);
    expect(starts).toHaveLength(2);
    await shot('writing');
    initial = false;
    await qcForm.getByRole('button').click();
    const list = page.getByRole('list', { name: 'Standard drafts' });
    await expect(list).toBeVisible();
    expect(starts[2]).toEqual({
      kind: 'checklist',
      draft: expect.any(String),
      body: checklist,
      craft: last,
      justification: 'Synthetic craft for browser checks',
    });
    await expect(page.getByText('Sample craft 201 · version 1', { exact: true })).toBeVisible();
    const status = list.locator('.std-status');
    await expect(status).toHaveText([
      'Awaiting approval',
      'older version',
      'approved',
      'Awaiting approval',
      'expired',
      'rejected',
      'used',
      'Draft',
      'Draft',
      'Draft',
      'Draft',
      'expired',
      'Draft',
    ]);
    const review = list.getByRole('listitem').filter({ hasText: 'Checklist for Sample craft 201' });
    await review.getByText('Review the exact draft').click();
    await expect(review).toContainText('QC.SAMPLE_CHIP · major · this craft');
    await expect(review).toContainText(qc.subjectRef);
    await expect(review).toContainText(uuid(110));
    const put = button('Put it in force');
    await expect(put).toHaveCount(1);
    const chosen = list.getByRole('listitem').filter({ has: put });
    await expect(chosen).toContainText('Packing specification · version 3');
    await chosen.getByText('Review the exact draft').click();
    const row = chosen.getByRole('row', { name: /very fragile/i });
    await expect(row.getByRole('cell')).toHaveText(['4', 'Yes', 'No']);
    await shot('review');
    await put.click();
    await expect(page.getByText('Version 3 is now in force.')).toBeVisible();
    await expect(page.getByText('Synthetic standards unavailable')).toBeVisible();
    await expect(put).toHaveCount(0);
    await button('Try again').click();
    await expect(list).toBeVisible();
    expect(activations).toEqual([{ draft: uuid(3), approvalId: uuid(103) }]);
    mayWrite = false;
    catalogue = false;
    await open();
    await expect(page.getByText(/^View only/)).toBeVisible();
    await expect(page.getByText(/^Catalogue access is needed/)).toBeVisible();
    await expect(page.getByText(/^No craft has/)).toHaveCount(0);
    await expect(page.getByText(/^Version 2 in force since/)).toBeVisible();
    await expect(page.getByText('Draft a specification')).toHaveCount(0);
    await expect(page.getByText('Draft a checklist')).toHaveCount(0);
    await expect(put).toHaveCount(0);
    expect(batches.at(-1)).toEqual([]);
    catalogue = true;
    await open();
    await expect(page.getByText('Sample craft 201 · version 1', { exact: true })).toBeVisible();
    await expect(page.getByText('Draft a checklist')).toHaveCount(0);
    await expect(put).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
}
