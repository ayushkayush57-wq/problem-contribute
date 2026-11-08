import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ensureStaff, staffLogin, STAFF } from './helpers';

test.describe('wave 2 D: admin data erasure', () => {
  test.beforeAll(() => { ensureStaff(STAFF); });

  test('page renders, is reachable from the nav, and has no serious a11y violations', async ({ page }) => {
    await staffLogin(page);
    await page.getByRole('link', { name: 'Data erasure' }).click();
    await expect(page).toHaveURL(/\/admin\/privacy\/erasure/);
    await expect(page.getByRole('heading', { level: 1, name: /Data erasure/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Plan an erasure' })).toBeVisible();
    // no open deletion requests in a fresh stack: the dry-run / plan buttons are disabled, never silently active
    await expect(page.getByRole('button', { name: 'Dry run' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Plan real run' })).toBeDisabled();
    await page.waitForLoadState('networkidle');
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(bad.map((v) => `${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });

  test('320px: no horizontal page overflow', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await staffLogin(page);
    await page.goto('/admin/privacy/erasure');
    await expect(page.getByRole('heading', { level: 1, name: /Data erasure/ })).toBeVisible();
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});
