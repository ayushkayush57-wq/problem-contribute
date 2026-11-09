import { expect, test, type Page } from '@playwright/test';
import { totp } from './helpers';
import { lastEmailLink, staffApi, uniq, withStepUp, type Api } from './crm-helpers';
import { STAFF, staffLogin, stepUpIfAsked } from './helpers';

/**
 * E12 partner portal, end to end through the real UI and API:
 * staff invite a partner user -> invitee sets a password from the emailed link -> password + TOTP sign in ->
 * partner reads its own products, uploads a rate feed -> staff apply it from the admin console (DRAFT slabs only).
 */
test.describe.configure({ mode: 'serial' });

const PASSWORD = 'PartnerPortal1!Pw';
let A: Api;

/** The API rejects a reused TOTP step; wait for a fresh window and retry once, like the staff helper. */
async function partnerSignIn(page: Page, email: string, secretRef: { v?: string }) {
  await page.goto('/partner/login');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Authenticator code').waitFor();
  if ((await page.getByText('Set up your authenticator').count()) > 0) secretRef.v = (await page.locator('code').first().innerText()).trim();
  expect(secretRef.v).toBeTruthy();
  for (let attempt = 0; attempt < 2; attempt++) {
    while (30_000 - (Date.now() % 30_000) < 2500) await page.waitForTimeout(500);
    await page.getByLabel('Authenticator code').fill(totp(secretRef.v!));
    await page.getByRole('button', { name: /Verify/ }).click();
    if (await page.waitForURL(/\/partner(\/(?!login).*)?$/, { timeout: 6000 }).then(() => true, () => false)) break;
    await page.waitForTimeout(31_000);
  }
  await expect(page).not.toHaveURL(/\/partner\/login/);
}

test('partner invitation, sign-in with TOTP, own products, rate feed upload and staff approval', async ({ browser }) => {
  test.setTimeout(600_000);
  A = await staffApi(browser, STAFF);
  const partners = (await A.get('/admin/partners?type=LENDER&status=APPROVED&pageSize=50')) as { id: string; publicId: string; displayName: string }[];
  const partner = partners.find((p) => p.displayName.startsWith('[DEV SAMPLE]')) ?? partners[0];
  test.skip(!partner, 'needs the dev catalogue seed (an approved lender)');
  const products = (await A.get(`/admin/products?partnerId=${partner!.id}&pageSize=5`)) as { publicId: string; name: string }[];
  expect(products.length).toBeGreaterThan(0);

  // staff creates the owner (step-up required); the invitation email carries a single-use password link
  const email = `owner-${uniq()}@lender.example.test`;
  await withStepUp(A, () => A.post(`/admin/partners/${partner!.id}/users`, { email, fullName: 'Lender Owner', role: 'OWNER' }));
  let link = '';
  await expect.poll(() => { try { link = lastEmailLink(email, /reset-password\?token=/); return link; } catch { return ''; } }, { timeout: 30_000 }).toContain('token=');
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(new URL(link).pathname + new URL(link).search);
  await page.getByLabel(/^New password/).fill(PASSWORD);
  await page.getByLabel('Confirm new password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Update password' }).click();
  await expect(page).toHaveURL(/\/portal\/login/);

  // anonymous and wrong-principal access is bounced to the partner login
  await page.goto('/partner/leads');
  await expect(page).toHaveURL(/\/partner\/login/);

  const secret: { v?: string } = {};
  await partnerSignIn(page, email, secret);
  // sign-in returns to the page that was asked for (the inbox); open the dashboard from the nav
  await page.getByRole('link', { name: 'Dashboard' }).click();
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
  await expect(page.getByText('Received', { exact: true })).toBeVisible();

  // inbox starts empty and says so
  await page.getByRole('link', { name: 'Lead inbox' }).click();
  await expect(page.getByRole('heading', { name: 'Lead inbox' })).toBeVisible();
  await expect(page.getByText('Nothing here yet')).toBeVisible();

  // products are the partner's own
  await page.getByRole('link', { name: 'Products & rates' }).click();
  await expect(page.getByText(products[0]!.name).first()).toBeVisible();

  // staff-only areas are not reachable with a partner session
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin\/login/);

  // rate feed: one valid row, one row for a product that is not this partner's
  await page.goto('/partner/feeds');
  const csv = ['productPublicId,rateBps,feeBps,minAmountMinor,maxAmountMinor,minTenureMonths,maxTenureMonths,minScore,maxScore,effectiveFrom',
    `${products[0]!.publicId},1450,100,5000000,500000000,12,60,700,900,2027-01-01`, 'prd_not_mine_000,1200,,,,,,,,2027-01-01'].join('\n');
  await page.locator('input[type=file]').setInputFiles({ name: 'rates.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  const result = page.getByRole('region', { name: 'Validation result' });
  await expect(result).toBeVisible();
  await expect(result).toContainText('1 row(s) valid, 1 with errors');
  await expect(result).toContainText('unknown product for your account');
  await expect(result).toContainText('Nothing is live until Fincaploan staff approve');

  // team + keys screens render for the owner
  await page.getByRole('link', { name: 'Team' }).click();
  await expect(page.getByRole('heading', { name: 'Team' })).toBeVisible();
  await expect(page.getByText(email)).toBeVisible();
  await page.getByRole('link', { name: 'API keys & webhooks' }).click();
  await expect(page.getByRole('heading', { name: 'Webhook console' })).toBeVisible();
  await page.getByRole('button', { name: 'Create key' }).click();
  await page.getByLabel('Name').fill('e2e key');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByText('This is the only time the full key is shown')).toBeVisible();
  await expect(page.locator('code').filter({ hasText: /^fpk_/ })).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('e2e key')).toBeVisible();

  // staff side: the run is visible and applying it creates DRAFT slabs only
  const sctx = await browser.newContext();
  const sp = await sctx.newPage();
  await staffLogin(sp, STAFF);
  await sp.goto('/admin/partner-ops/feeds');
  await expect(sp.getByRole('heading', { name: 'Partner rate feeds' })).toBeVisible();
  await sp.getByRole('row').filter({ hasText: partner!.displayName }).first().click();
  await sp.getByRole('button', { name: 'Apply as DRAFT slabs' }).click();
  await sp.getByRole('dialog').getByRole('button', { name: 'Create DRAFT slabs' }).click();
  await stepUpIfAsked(sp, STAFF);
  await expect(sp.getByText(/1 DRAFT slab\(s\) created/)).toBeVisible();
  await sp.goto('/admin/partner-ops');
  await expect(sp.getByRole('heading', { name: 'Partner operations' })).toBeVisible();
  await expect(sp.getByText(partner!.displayName).first()).toBeVisible();
  await sp.goto('/admin/analytics');
  await expect(sp.getByRole('heading', { name: 'Analytics' })).toBeVisible();
  await sp.goto('/admin/experiments');
  await expect(sp.getByRole('heading', { name: 'Experiments' })).toBeVisible();

  // the partner sees the staff decision
  await page.goto('/partner/feeds');
  await page.getByRole('row').filter({ hasText: 'Applied' }).first().click();
  await expect(page.getByRole('region', { name: 'Validation result' })).toContainText('Applied');

  await sctx.close();
  await ctx.close();
});

test('partner login page rejects bad credentials without revealing which part was wrong', async ({ page }) => {
  await page.goto('/partner/login');
  await page.getByLabel('Work email').fill('nobody@lender.example.test');
  await page.getByLabel('Password').fill('Wrong-Password-1');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('alert')).toContainText('Invalid credentials');
});
