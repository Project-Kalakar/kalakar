/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const at = '2026-12-25T09:30:00.000Z';
const id = (n: number) => '019b1000-0000-7000-8000-00000000000' + String(n);
const actor = 'user_' + '1'.repeat(26);
const other = 'user_' + '2'.repeat(26);
const artisan = 'artisan_' + '1'.repeat(26);
const piece = 'piece_' + '1'.repeat(26);
const craft = 'craft_' + '1'.repeat(26);
const registration = {
  registration: id(1),
  registrationNumber: 'SYNTH-001',
  applicationNumber: 'TEST-001',
  giName: 'Sample weaving (synthetic)',
  giClass: 24,
  goodsDescription: 'Sample woven goods',
  protectedScope: 'A synthetic registration with a longer description for testing the table.',
  registeredProprietor: 'Sample makers’ association',
  territory: 'Sample district',
  journalNumber: 'SYNTH-J',
  craft,
  status: 'registered',
  registeredOn: '2020-01-01',
  validUntil: '2099-01-01',
};
const list = [
  registration,
  {
    ...registration,
    registration: id(2),
    registrationNumber: 'SYNTH-002',
    giName: 'Lapsed sample',
    status: 'lapsed',
  },
  {
    ...registration,
    registration: id(3),
    registrationNumber: 'SYNTH-003',
    giName: 'Other craft',
    craft: 'craft_' + '2'.repeat(26),
  },
  {
    ...registration,
    registration: id(4),
    registrationNumber: 'SYNTH-004',
    giName: 'Removed sample',
    status: 'removed',
  },
  {
    ...registration,
    registration: id(5),
    registrationNumber: 'SYNTH-005',
    giName: 'Expired sample',
    validUntil: '2025-01-01',
  },
  {
    ...registration,
    registration: id(6),
    registrationNumber: 'SYNTH-006',
    giName: 'Future sample',
    registeredOn: '2098-01-01',
  },
];
const claim = {
  claim: id(7),
  piece,
  registration: id(1),
  giName: registration.giName,
  seq: 1,
  decision: 'claimed',
  basis: 'GI.SYNTHETIC_BASIS',
  claimedBy: actor,
  verifiedBy: null,
  reasonCode: null,
  supersedes: null,
  decidedAt: null,
  occurredAt: at,
};
const peer = { ...claim, claim: id(8), piece: 'piece_' + '2'.repeat(26), claimedBy: other };
const link = {
  seq: 1,
  type: 'PieceRegistered',
  occurredAt: at,
  recordedAt: at,
  reasonCode: null,
  actor,
  confidence: 'confirmed',
  onBehalfOf: null,
  asset: null,
  previousPrefix: null,
  entryPrefix: 'aaaa222222',
};
const view = {
  piece,
  artisan,
  craft,
  checkedAt: at,
  mintedAt: at,
  verificationRef: 'CQ31REXGRJ15',
  chain: 'prov_' + '1'.repeat(26),
  brokenAt: null,
  giClaims: [],
  links: [
    link,
    {
      ...link,
      seq: 2,
      type: 'MakingRecorded',
      confidence: 'reported',
      onBehalfOf: artisan,
      previousPrefix: link.entryPrefix,
      entryPrefix: 'bbbb333333',
      asset: 'asset_' + '1'.repeat(26),
    },
    {
      ...link,
      seq: 3,
      type: 'QualityChecked',
      actor: other,
      previousPrefix: 'bbbb333333',
      entryPrefix: 'cccc444444',
    },
  ],
};

for (const width of [390, 1440])
  test('staff provenance and GI controls at ' + String(width), async ({ page }, info) => {
    let full = true;
    let broken = false;
    let missing = false;
    let decided = false;
    let access = true;
    const lookups: unknown[] = [];
    const decisions: unknown[] = [];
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
          mayApprove: false,
          elevatedUntil: null,
          sessionExpiresAt: '2099-01-01T00:00:00.000Z',
          permissions: !access
            ? ['piece.view']
            : full
              ? [
                  'provenance.view',
                  'provenance.gi.claim',
                  'provenance.gi.verify',
                  'provenance.gi.registry.edit',
                ]
              : ['provenance.view'],
        });
      if (path === '/overview') return reply({ at, synthetic: true });
      if (path === '/provenance/view') {
        lookups.push(request.postDataJSON());
        if (missing)
          return route.fulfill({
            status: 404,
            json: { title: 'Piece not found', status: 404, code: 'PROVENANCE.UNKNOWN_PIECE' },
          });
        return reply({ ...view, brokenAt: broken ? 2 : null });
      }
      if (path === '/provenance/gi/codes' && full)
        return reply({
          synthetic: true,
          bases: ['GI.SYNTHETIC_BASIS'],
          refusals: ['GI.SYNTHETIC_REFUSAL'],
          withdrawals: ['GI.SYNTHETIC_WITHDRAWAL'],
        });
      if (path === '/provenance/gi/registrations') return reply(list);
      const refusal = {
        ...peer,
        claim: id(9),
        seq: 2,
        decision: 'refused',
        reasonCode: 'GI.SYNTHETIC_REFUSAL',
        verifiedBy: actor,
        decidedAt: at,
      };
      if (path === '/provenance/gi/claims') return reply([claim, decided ? refusal : peer]);
      if (path === '/provenance/gi/claims/decide' && full) {
        decisions.push(request.postDataJSON());
        decided = true;
        return reply(refusal);
      }
      unexpected.push(path);
      return route.fulfill({ status: 403, json: { title: 'Unexpected request', status: 403 } });
    });
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const open = async (name: string) => {
      if (width === 390) await button('Menu').click();
      await button(name).click();
    };
    const fits = async () => {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
        .toBe(0);
    };
    const shot = async (name: string) => {
      await fits();
      await info.attach(name + '-' + String(width), {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      });
    };
    await page.goto('/');
    await open('Provenance');
    const field = page.getByLabel('Verification code or piece ID');
    const code = page.getByLabel('Verification reference');
    await field.fill(piece);
    await button('Look up').click();
    await expect(code).toHaveText('CQ31-REXG-RJ15');
    await expect(page.getByText('The chain verifies.')).toBeVisible();
    const history = page.getByRole('list', { name: 'Record of ' + piece });
    await expect(history.getByRole('listitem')).toHaveCount(3);
    await expect(history.getByRole('listitem').nth(1)).toContainText('Making recorded');
    await expect(history.getByRole('listitem').nth(1)).toContainText(
      'prev aaaa222222 → bbbb333333',
    );
    await expect(page.getByLabel('GI registration', { exact: true }).locator('option')).toHaveText([
      'Sample weaving (synthetic) (SYNTH-001)',
    ]);
    await shot('valid');
    broken = true;
    await field.fill('cq31-rexg-rj15');
    await expect(code).toHaveCount(0);
    await button('Look up').click();
    await expect(page.getByText('The chain does not verify at entry 2.')).toBeVisible();
    await expect(history.getByRole('listitem').nth(1)).toContainText('Verification failed here');
    await expect(history.getByText('Verification failed here')).toHaveCount(1);
    await expect(page.getByText('The chain verifies.')).toHaveCount(0);
    expect(lookups).toEqual([{ piece }, { verificationRef: 'cq31-rexg-rj15' }]);
    await expect(page.getByLabel('GI registration', { exact: true })).toHaveCount(0);
    await shot('broken');
    missing = true;
    await button('Look up').click();
    await expect(page.getByText(/Piece not found/)).toBeVisible();
    await expect(code).toHaveCount(0);
    await expect(button('Claim this GI for the piece')).toHaveCount(0);
    await open('GI registrations');
    const registry = page.getByRole('table', { name: 'GI registrations' });
    await expect(registry.getByText('Sample makers’ association')).toHaveCount(list.length);
    await expect(registry.getByText('Sample district').first()).toBeVisible();
    await expect(button('Change SYNTH-004')).toHaveCount(0);
    await expect(registry.getByText('Validity ended')).toHaveCount(1);
    await expect(registry.getByText('Not yet in force')).toHaveCount(1);
    await expect(registry.getByRole('row').filter({ hasText: 'Expired sample' })).toContainText(
      'Validity ended',
    );
    await expect(registry.getByRole('row').filter({ hasText: 'Future sample' })).toContainText(
      'Not yet in force',
    );
    await shot('registrations');
    await button('Change SYNTH-001').click();
    await expect(page.getByRole('dialog')).toContainText('Removal is final.');
    await page.keyboard.press('Escape');
    const claims = page.getByRole('tab', { name: /Claims/ });
    await page.getByRole('tab', { name: /Registrations/ }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(claims).toHaveAttribute('aria-selected', 'true');
    await expect(button('Review')).toHaveCount(1);
    await expect(page.getByText('Another person must decide.')).toBeVisible();
    await shot('claims');
    await button('Review').click();
    const modal = page.getByRole('dialog', { name: 'Claim review' });
    await expect(modal).toContainText(other);
    await modal.getByLabel('Decision').selectOption('refused');
    await expect(button('Verify the claim')).toHaveCount(0);
    await expect(modal.getByLabel('Refusal reason').locator('option')).toHaveText([
      'GI.SYNTHETIC_REFUSAL (synthetic, for testing)',
    ]);
    await button('Refuse the claim').click();
    await expect(page.getByText('Decision recorded.')).toBeVisible();
    await expect(page.getByText('refused', { exact: true })).toBeVisible();
    await expect(button('Review')).toHaveCount(0);
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      decision: 'refused',
      claim: peer.claim,
      reasonCode: 'GI.SYNTHETIC_REFUSAL',
    });
    full = false;
    decided = false;
    missing = false;
    await page.reload();
    await open('GI registrations');
    await expect(registry.getByText('SYNTH-001')).toBeVisible();
    await expect(button('Change SYNTH-001')).toHaveCount(0);
    await expect(page.getByText('Record a GI registration')).toHaveCount(0);
    await claims.click();
    await expect(page.getByText('claimed', { exact: true })).toHaveCount(2);
    await expect(button('Review')).toHaveCount(0);
    await open('Provenance');
    await field.fill(piece);
    await button('Look up').click();
    await expect(code).toBeVisible();
    await expect(button('Claim this GI for the piece')).toHaveCount(0);
    access = false;
    await page.reload();
    if (width === 390) await button('Menu').click();
    await expect(button('Pieces')).toBeVisible();
    await expect(button('GI registrations')).toHaveCount(0);
    await expect(button('Provenance')).toHaveCount(0);
    expect(unexpected).toEqual([]);
  });
