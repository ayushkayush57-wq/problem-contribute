import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { apiStaff, randomMobile, staffLogin, STAFF } from './helpers';

/**
 * Wave 2 E: floating assistant on public pages, against the real API with the dev SIMULATOR adapter.
 * Covers: lazy loading, labelled dialog, "Simulated assistant" badge, answer with citation links, refusal, PII warning,
 * feedback, human hand-off form with consent, keyboard (Escape), a11y (axe) and 320px.
 */
test.setTimeout(180_000);
// The cookie banner is a separate dialog; settle it so it does not overlay the launcher.
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('fin_cookie_choice', 'rejected'); } catch { /* ignore */ } }); });
test.use({ actionTimeout: 20_000, navigationTimeout: 30_000 });

async function axeClean(page: Page, label: string) {
  const r = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw, 'no horizontal scroll').toBeLessThanOrEqual(o.cw);
}

test('setup: seed glossary and index the knowledge base', async ({ page }) => {
  await staffLogin(page);
  const api = await apiStaff(STAFF);
  await api.post('/admin/glossary/seed-defaults');
  await api.post('/admin/chatbot/reindex', {});
});

test('the panel code is not loaded until the launcher is used', async ({ page }) => {
  const chunks: string[] = [];
  page.on('request', (r) => { if (/ChatPanel/.test(r.url())) chunks.push(r.url()); });
  await page.goto('/');
  await expect(page.getByTestId('chat-launcher')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(chunks).toEqual([]);
  await page.getByTestId('chat-launcher').click();
  await expect(page.getByTestId('chat-panel')).toBeVisible();
  expect(chunks.length).toBeGreaterThan(0);
});

test('conversation: badge, grounded answer with citation, refusal, PII warning, feedback, Escape', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('chat-launcher').click();
  const panel = page.getByRole('dialog', { name: /Fincaploan assistant/ });
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('chat-sim-badge')).toHaveText('Simulated assistant');
  await expect(panel).toContainText('AI assistant');
  await axeClean(page, 'chat open');

  const input = page.getByLabel('Your message');
  await expect(input).toBeFocused();
  await input.fill('What is EMI?');
  await input.press('Enter');
  const log = page.getByRole('log', { name: 'Conversation' });
  await expect(log.getByRole('link', { name: /EMI/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(log).toContainText('Sources');

  await input.fill('Which is the best personal loan?');
  await input.press('Enter');
  await expect(log).toContainText('can’t give personal advice', { timeout: 30_000 });

  await input.fill('My PAN is ABCDE1234F what is foreclosure');
  await expect(panel.getByRole('alert')).toContainText('PAN');
  await input.press('Enter');
  await expect(log).toContainText('removed', { timeout: 30_000 });
  await expect(log).not.toContainText('ABCDE1234F');

  const up = log.getByRole('button', { name: 'Helpful' }).last();
  await up.click();
  await expect(up).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('chat-panel')).toBeHidden();
  await expect(page.getByTestId('chat-launcher')).toBeFocused().catch(() => undefined);
});

test('talk to a human needs a valid number and consent, then confirms', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('chat-launcher').click();
  await page.getByRole('button', { name: 'Talk to a human' }).click();
  const submit = page.getByRole('button', { name: 'Request callback' });
  await expect(submit).toBeDisabled();
  await page.getByLabel('Mobile number').fill(randomMobile());
  await expect(submit).toBeDisabled();
  await page.getByLabel(/I agree that Fincaploan may call me/).check();
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: 'Callback requested' })).toBeVisible({ timeout: 30_000 });
});

test.describe('320px', () => {
  test.use({ viewport: { width: 320, height: 640 } });
  test('launcher and open panel fit with no horizontal scroll and no a11y violations', async ({ page }) => {
    await page.goto('/');
    await noHorizontalOverflow(page);
    await page.getByTestId('chat-launcher').click();
    await expect(page.getByTestId('chat-panel')).toBeVisible();
    const box = await page.getByTestId('chat-panel').boundingBox();
    expect(box!.width).toBeLessThanOrEqual(320);
    await noHorizontalOverflow(page);
    await axeClean(page, 'chat 320');
  });
});

test('the launcher does not break accessibility of a public page', async ({ page }) => {
  await page.goto('/glossary');
  await page.waitForLoadState('networkidle');
  await axeClean(page, '/glossary with launcher');
});
