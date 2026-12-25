/// <reference lib="dom" />
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const at = '2026-12-25T09:30:00.000Z';

const actor = 'user_' + '1'.repeat(26);
const first = '2026-12-25T09:30:00.123456Z';
const updated = '2026-12-25T09:30:00.123457Z';
const second = '2026-12-25T09:30:00.123458Z';
for (const width of [390, 1440])
  test(
    'switch changes, missing state and permissions at ' + String(width),
    async ({ page }, info) => {
      let edit = true;
      let access = true;
      let missing = false;
      let changed = false;
      let stale = true;
      const writes: unknown[] = [];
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
              : edit
                ? ['system.flags.edit', 'system.audit.view']
                : ['system.audit.view'],
          });
        if (path === '/overview') return reply({ at, synthetic: true });
        const result = { engaged: false, reason: null, changedAt: second, changedBy: actor };
        if (path === '/switches/artisan-self-registration' && access)
          return reply(
            missing
              ? { engaged: true, changedBy: null, changedAt: null, reason: null }
              : changed
                ? result
                : {
                    engaged: true,
                    changedAt: stale ? first : updated,
                    changedBy: actor,
                    reason: stale ? 'Synthetic pause' : 'Another pause',
                  },
          );
        if (path === '/switches/artisan-self-registration/change' && edit) {
          writes.push(request.postDataJSON());
          if (writes.length === 1)
            return route.fulfill({
              status: 401,
              json: { status: 401, title: 'Sign-in refused', code: 'AUTH.SESSION_OVER' },
            });
          if (stale)
            return route.fulfill({
              status: 409,
              json: { status: 409, title: 'Reload the switch', code: 'ARTISAN.SWITCH_CHANGED' },
            });
          changed = true;
          return reply({ result, elevatedUntil: at });
        }
        if (path === '/audit/search' && access && changed)
          return reply({
            lines: [first, second].map((when) => ({
              auditRef: 'synthetic-' + when,
              occurredAt: when,
              recordedAt: when,
              entityType: 'artisan_switch',
              entityId: 'artisan_self_registration',
              changeKind: 'update',
              onBehalfOf: null,
              permissionUsed: 'system.flags.edit',
              grantedVia: 'role',
              roleId: null,
              sessionId: null,
              elevation: 'step_up',
              elevationId: null,
              approvedBy: null,
              before: null,
              correlationId: 'synthetic',
              causationId: null,
              isSynthetic: true,
              service: 'SVC-02',
              actor,
              action: 'registration_changed',
              after: {
                changed_at: when,
                reason: when === first ? 'Stale reason' : 'Synthetic reopened',
              },
            })),
            next: null,
          });
        unexpected.push(path);
        return route.fulfill({ status: 403, json: { status: 403, title: 'Unexpected request' } });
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

      const control = page.getByRole('switch', { name: 'Artisan self-registration' });
      const form = page.getByRole('form', { name: 'Change artisan self-registration' });
      const code = form.getByLabel('Authenticator code');
      const launch = async () => {
        await page.goto('/');
        await open('Settings and switches');
      };
      await launch();
      await expect(control).not.toBeChecked();
      await expect(page.getByText(/Synthetic pause/)).toBeVisible();
      await expect(page.getByText('Unavailable', { exact: true })).toBeVisible();
      await expect(page.getByRole('switch')).toHaveCount(1);
      await control.click();
      await button('Cancel').click();
      await expect(form).toHaveCount(0);
      expect(writes).toEqual([]);
      await control.click();
      await form.getByLabel('Reason').fill('Synthetic reopened');
      await button('Turn on').click();
      expect(writes).toEqual([]);
      await code.fill('333333');
      await button('Turn on').click();
      await expect(page.getByText(/Sign-in refused/)).toBeVisible();
      expect(writes).toHaveLength(1);
      await expect(code).toHaveValue('');
      await code.fill('111111');
      await shot('confirmation');
      await button('Turn on').click();
      await expect(page.getByText(/Reload the switch/)).toBeVisible();
      await expect(button('Reload switch')).toBeVisible();
      await expect(control).not.toBeChecked();
      await expect(code).toHaveValue('');
      await expect(form.getByLabel('Reason')).toHaveValue('Synthetic reopened');
      stale = false;
      await button('Reload switch').click();
      await expect(page.getByText(/Another pause/)).toBeVisible();
      await expect(form).toHaveCount(0);
      await control.click();
      await form.getByLabel('Reason').fill('Synthetic reopened');
      await code.fill('222222');
      await button('Turn on').click();
      await expect(control).toBeChecked();
      await expect(page.getByText('Artisan self-registration turned on.')).toBeVisible();
      await expect(form).toHaveCount(0);
      expect(writes).toEqual(
        ['333333', '111111', '222222'].map((code, index) => ({
          engaged: false,
          reason: 'Synthetic reopened',
          code,
          expectedAt: index < 2 ? first : updated,
        })),
      );
      edit = false;
      await launch();
      await expect(control).toBeDisabled();
      await expect(page.getByText(/Synthetic reopened/)).toBeVisible();
      await expect(page.getByText(/Stale reason/)).toHaveCount(0);
      await shot('readonly');
      missing = true;
      edit = true;
      await launch();
      await expect(page.getByText(/record is missing/)).toBeVisible();
      await expect(control).toBeDisabled();
      await expect(control).not.toBeChecked();
      access = false;
      await page.goto('/');
      if (width === 390) await button('Menu').click();
      await expect(button('Overview')).toBeVisible();
      await expect(button('Settings and switches')).toHaveCount(0);
      expect(unexpected).toEqual([]);
    },
  );
