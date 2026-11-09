import AxeBuilder from '@axe-core/playwright';
import { expect as baseExpect, test, type Page } from '@playwright/test';
import { randomMobile } from './helpers';

// Results arrive from live polling and server-side re-queries: give assertions more than the 5 s default.
const expect = baseExpect.configure({ timeout: 20_000 });

/** Needs the dev quote insurers: `pnpm seed:dev-quotes` (the e2e stack script runs it). */

async function contactAndConsent(page: Page, name = 'Asha Rao') {
  await expect(page.getByRole('heading', { name: 'Contact and consent' })).toBeVisible();
  await page.getByLabel('Full name').fill(name);
  await page.getByLabel('Mobile number').fill(randomMobile());
  await page.getByLabel('I have read and agree to the above').check();
  await page.getByRole('button', { name: 'Get quotes' }).click();
  await expect(page).toHaveURL(/\/results\/qte_/, { timeout: 30_000 });
}
const next = (page: Page) => page.getByRole('button', { name: 'Continue', exact: true }).click();

async function expectNoOverflow(page: Page) {
  const w = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(w.sw).toBeLessThanOrEqual(w.cw + 1);
}
async function expectA11y(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}

async function confirmSelection(page: Page, advisor = false) {
  const dlg = page.getByRole('dialog');
  await expect(dlg).toBeVisible();
  // consent texts load asynchronously: wait for all of them before ticking
  await expect(dlg.getByRole('checkbox')).toHaveCount(advisor ? 2 : 3);
  for (const box of await dlg.getByRole('checkbox').all()) await box.check();
  await dlg.getByRole('button', { name: advisor ? 'Request a call' : 'Confirm and continue' }).click();
  await expect(page.getByTestId('reference')).toHaveText(/^lead_/);
}

test.describe('E3 insurance quotes', () => {
  test.describe.configure({ timeout: 120_000 });
  test.use({ actionTimeout: 20_000 });
  // The floating chat launcher sits over the bottom-right of long forms; these tests are about quotes, not chat.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const st = document.createElement('style'); st.textContent = '[data-testid="chat-launcher"]{display:none!important}'; document.head.appendChild(st); }); });
  });
  test('health: stepwise form, progress, filters, sort, add-on re-pricing, compare, select -> reference', async ({ page }) => {
    await page.goto('/insurance');
    await page.getByRole('link', { name: /Health insurance/ }).first().click();
    await expect(page).toHaveURL(/\/insurance\/quote\/health$/);
    await expect(page.getByRole('heading', { name: 'Health insurance: get quotes' })).toBeVisible(); // lazy route has rendered
    await expectA11y(page);

    // step 1: validation then members
    await next(page);
    await expect(page.getByText('Enter age in years')).toBeVisible();
    await page.getByLabel('Age (years)').fill('34');
    await page.getByLabel('Gender').selectOption('M');
    await page.getByRole('button', { name: 'Add a member' }).click();
    await page.getByLabel('Age (years)').nth(1).fill('31');
    await page.getByLabel('Gender').nth(1).selectOption('F');
    await next(page);
    // step 2
    await page.getByLabel('Pincode').fill('560001');
    await next(page);
    // step 3
    await expect(page.getByRole('heading', { name: 'Existing conditions' })).toBeVisible();
    await next(page);
    await contactAndConsent(page);

    // results
    await expect(page).toHaveURL(/\/results\/qte_/);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    await expect(page.getByTestId('sim-banner')).toContainText('Simulated quote');
    const cards = page.getByRole('article');
    await expect(cards).toHaveCount(3);
    await expect(cards.first().getByText('Simulated quote', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/subject matter of solicitation/i).first()).toBeVisible();
    await expect(page.getByTestId('ranking-note')).toContainText('never influenced by commissions');
    await expectA11y(page);

    // sort by premium ascending is the default
    const premiums = async () => (await page.getByTestId('plan-premium').allInnerTexts()).map((t) => Number(t.replace(/[^\d]/g, '')));
    const asc = await premiums();
    expect([...asc].sort((a, b) => a - b)).toEqual(asc);
    await page.getByLabel('Sort by').selectOption('premium_desc');
    await expect.poll(premiums).toEqual([...asc].reverse());

    // filter to one insurer (server-side)
    const firstInsurer = page.getByRole('group', { name: 'Insurer' }).getByRole('checkbox').first();
    await firstInsurer.check();
    await expect(cards).toHaveCount(1);
    await expect(page.getByTestId('result-count')).toContainText('Showing 1 of 3');
    await firstInsurer.uncheck();
    await expect(cards).toHaveCount(3);

    // add-on re-prices the card
    const card = cards.first();
    const before = (await card.getByTestId('plan-premium').innerText()).replace(/[^\d]/g, '');
    await card.getByRole('checkbox', { name: /Critical illness cover/ }).check();
    await expect.poll(async () => (await card.getByTestId('plan-premium').innerText()).replace(/[^\d]/g, '')).not.toBe(before);

    // compare tray (up to 4) and canonical diff
    await cards.nth(0).getByLabel(/^Compare/).check();
    await cards.nth(1).getByLabel(/^Compare/).check();
    await page.getByRole('button', { name: 'Compare now' }).click();
    const table = page.getByRole('dialog').getByRole('table');
    await expect(table).toBeVisible();
    await expect(table.getByText('Annual premium (incl. GST)')).toBeVisible();
    await expect(table.getByText('Claim settlement ratio')).toBeVisible();
    await expect(page.getByRole('dialog').getByText('Simulated quote').first()).toBeVisible();
    await page.keyboard.press('Escape');

    // select -> confirmation with reference + what happens next
    await cards.nth(1).getByRole('button', { name: /^Continue with/ }).click();
    await confirmSelection(page);
    await expect(page.getByText('What happens next')).toBeVisible();
    await expect(page.getByRole('status').getByText('Simulated quote').first()).toBeVisible();
  });

  test('health: talk to an advisor creates a request without choosing a plan', async ({ page }) => {
    await page.goto('/insurance/quote/health');
    await page.getByLabel('Age (years)').fill('40');
    await page.getByLabel('Gender').selectOption('M');
    await next(page);
    await page.getByLabel('Pincode').fill('110001');
    await next(page);
    await next(page);
    await contactAndConsent(page);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Talk to an advisor' }).click();
    await confirmSelection(page, true);
    await expect(page.getByRole('heading', { name: 'Advisor call requested' })).toBeVisible();
  });

  test('term: dob/income validation, CSR from catalogue with year and source, select', async ({ page }) => {
    await page.goto('/insurance/quote/term');
    await page.getByLabel('Date of birth').fill('2020-01-01');
    await page.getByRole('radio', { name: 'Male', exact: true }).check();
    await next(page);
    await expect(page.getByText(/between ages 18 and 65/)).toBeVisible();
    await page.getByLabel('Date of birth').fill('1992-04-10');
    await next(page);
    await page.getByLabel('Annual income (₹)').fill('2400000');
    await next(page);
    await next(page);
    await contactAndConsent(page);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    const cards = page.getByRole('article');
    await expect(cards).toHaveCount(3);
    await expect(cards.first()).toContainText(/FY2024/);
    await expect(cards.first()).toContainText('DEV SAMPLE DATA');
    await page.getByLabel('Sort by').selectOption('csr');
    await expect(page.getByTestId('ranking-note')).toContainText('claim settlement ratio');
    await cards.first().getByRole('button', { name: /^Continue with/ }).click();
    await confirmSelection(page);
  });

  test('car: registration lookup (simulated), previous policy, add-ons, select', async ({ page }) => {
    await page.goto('/insurance/quote/car');
    await page.getByLabel('Registration number').fill('KA01AB1234');
    await page.getByRole('button', { name: 'Fetch details' }).click();
    await expect(page.getByText('Simulated lookup')).toBeVisible();
    await expect(page.getByLabel('Make')).not.toHaveValue('');
    await next(page);
    await page.getByLabel('Previous policy expiry date').fill(new Date(Date.now() + 15 * 86_400_000).toISOString().slice(0, 10));
    await next(page);
    await page.getByRole('checkbox', { name: 'Zero depreciation' }).check();
    await next(page);
    await contactAndConsent(page);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    const card = page.getByRole('article').first();
    await expect(card.getByRole('checkbox', { name: /Zero depreciation/ })).toBeChecked();
    await card.getByRole('checkbox', { name: /Engine protect/ }).check();
    await card.getByRole('button', { name: /^Continue with/ }).click();
    await confirmSelection(page);
  });

  test('resume a half-finished form, and unknown plates fall back to manual entry', async ({ page }) => {
    await page.goto('/insurance/quote/two_wheeler');
    await page.getByLabel('Registration number').fill('MH12DE0000');
    await page.getByRole('button', { name: 'Fetch details' }).click();
    await expect(page.getByText(/could not find this vehicle/i)).toBeVisible();
    await page.getByLabel('Make').fill('Honda');
    await page.getByLabel('Model').fill('Activa 6G');
    await page.getByLabel('Variant').fill('DLX');
    await page.getByLabel('City of registration').fill('Pune');
    await next(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Continue where you left off?' })).toBeVisible();
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByRole('heading', { name: 'Previous policy' })).toBeVisible();
  });

  test('travel: stepwise form produces simulated quotes', async ({ page }) => {
    await page.goto('/insurance/quote/travel');
    const d = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    await page.getByLabel('Destination(s)').fill('France, Italy');
    await page.getByLabel('Start date').fill(d(20));
    await page.getByLabel('Return date').fill(d(28));
    await next(page);
    await page.getByLabel(/Traveller 1 age/).fill('35');
    await next(page);
    await next(page);
    await contactAndConsent(page);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    await expect(page.getByRole('article').first().getByText('Simulated quote', { exact: true }).first()).toBeVisible();
  });

  test('mobile 320px: form and results do not overflow and stay accessible', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto('/insurance/quote/health');
    await page.getByLabel('Age (years)').fill('34');
    await page.getByLabel('Gender').selectOption('M');
    await expectNoOverflow(page);
    await next(page);
    await page.getByLabel('Pincode').fill('560001');
    await next(page);
    await next(page);
    await contactAndConsent(page);
    await expect(page.getByTestId('progress-text')).toHaveText(/3 of 3 insurers responded/, { timeout: 30_000 });
    await expect(page.getByRole('article').first()).toBeVisible();
    await expectNoOverflow(page);
    await expectA11y(page);
    await page.getByRole('article').first().getByLabel(/^Compare/).check();
    await page.getByRole('article').nth(1).getByLabel(/^Compare/).check();
    await expectNoOverflow(page);
  });

  test('an unknown quote link says so instead of failing', async ({ page }) => {
    await page.goto('/insurance/quote/health/results/qte_doesnotexist');
    await expect(page.getByText('We cannot open this quote')).toBeVisible();
  });
});
