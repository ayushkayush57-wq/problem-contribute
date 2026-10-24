import { expect, test } from '@playwright/test';
import { lastOtp, randomMobile } from './helpers';

test.describe('visitor journeys (real backend)', () => {
  test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.clear()); });

  test('1. visitor finds a loan product and opens its detail page', async ({ page }) => {
    await page.goto('/loans/personal_loan');
    const card = page.getByRole('link', { name: /Instant Personal Loan/ }).first();
    await expect(card).toBeVisible();
    await card.click();
    await expect(page).toHaveURL(/\/products\/dev-instant-personal-loan/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Instant Personal Loan');
    await expect(page.getByText(/Last verified/).first()).toBeVisible();
  });

  test('2. visitor calculates an EMI using the backend calculator', async ({ page }) => {
    await page.goto('/calculators/emi');
    await expect(page.getByRole('heading', { name: 'EMI calculator' })).toBeVisible();
    // 5,00,000 @ 10.5% for 60 months -> the API answers; we only assert it rendered an INR figure and the disclaimer.
    await expect(page.getByText(/MONTHLY EMI/i)).toBeVisible();
    await expect(page.getByText(/₹10,746/).first()).toBeVisible();
    await expect(page.getByText(/not an offer|not a loan offer/i).first()).toBeVisible();
  });

  test('3. visitor submits a valid enquiry with consent', async ({ page }) => {
    await page.goto('/enquire/dev-instant-personal-loan');
    await page.getByLabel('Full name').fill('Asha Verma');
    await page.getByLabel('Mobile number').fill(randomMobile());
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('checkbox').first().check();
    await page.getByRole('button', { name: 'Submit enquiry' }).click();
    await expect(page.getByText(/lead_[a-z0-9]+/i)).toBeVisible();
  });

  test('3b. invalid mobile is rejected before submit', async ({ page }) => {
    await page.goto('/enquire/dev-instant-personal-loan');
    await page.getByLabel('Full name').fill('Asha Verma');
    await page.getByLabel('Mobile number').fill('12345');
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByRole('alert').first()).toBeVisible();
  });
});

test.describe('customer', () => {
  test('4. customer signs in with OTP and sees account pages', async ({ page }) => {
    test.skip(!process.env.E2E_API_LOG, 'needs E2E_API_LOG (dev SMS simulator output)');
    const mobile = randomMobile();
    await page.goto('/login');
    await page.getByLabel('Mobile number').fill(mobile);
    await page.getByRole('button', { name: 'Send code' }).click();
    await expect(page.getByLabel('6-digit code')).toBeVisible();
    let code = '';
    await expect.poll(() => { try { code = lastOtp(mobile.slice(-4)); return code; } catch { return ''; } }, { timeout: 10_000 }).toMatch(/^\d{6}$/);
    await page.getByLabel('6-digit code').fill(code);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page).toHaveURL(/\/account/);
    await page.goto('/account/applications');
    await expect(page.getByRole('heading', { name: /application/i }).first()).toBeVisible();
  });
});

test.describe('access control', () => {
  test('10a. anonymous visitors are redirected away from protected areas', async ({ page }) => {
    await page.goto('/admin/products'); await expect(page).toHaveURL(/\/admin\/login/);
    await page.goto('/account'); await expect(page).toHaveURL(/\/login/);
    await page.goto('/portal/dashboard'); await expect(page).toHaveURL(/\/portal\/login/);
  });

  test('10b. the API refuses protected data without a token', async ({ request }) => {
    for (const p of ['/admin/leads', '/me', '/portal/me', '/admin/commissions']) {
      const r = await request.get(`${process.env.E2E_API_URL ?? 'http://localhost:3100/api/v1'}${p}`);
      expect(r.status(), p).toBe(401);
    }
  });
});
