import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { customerLogin, ensureStaff, STAFF, staffLogin } from './helpers';

const root = resolve(import.meta.dirname, '../..');

/** Open application for the customer, created through the backend's own dev script (set-up only). */
function makeApplication(mobile: string): string {
  const out = execFileSync(
    'pnpm',
    ['-s', 'exec', 'ts-node', 'scripts/dev-make-application.ts', mobile],
    { cwd: root, env: { ...process.env }, stdio: 'pipe' },
  )
    .toString()
    .trim()
    .split('\n');
  const id = out.at(-1)!.trim();
  expect(id).toMatch(/^app_/);
  return id;
}

async function expectNoSeriousA11y(page: Page) {
  const r = await new AxeBuilder({ page })
    .exclude('[data-sonner-toaster]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const pdf = (tag: string) => ({
  name: `${tag}.pdf`,
  mimeType: 'application/pdf',
  buffer: Buffer.from(`%PDF-1.4\n% ${tag} ${Date.now()}\n%%EOF`),
});

test.describe('Wave 2 B: document vault, co-applicant, employer verification', () => {
  test.beforeEach(() => {
    expect.configure({ timeout: 15_000 });
  });

  test('vault: upload, Aadhaar guard, simulated extraction confirmed by the customer, share and withdraw (320px, axe)', async ({
    page,
  }) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: 320, height: 800 });
    const mobile = await customerLogin(page);
    const appId = makeApplication(mobile);

    await page.goto('/account/vault');
    await expect(page.getByRole('heading', { level: 1, name: 'Document vault' })).toBeVisible();
    await expect(page.getByText('Your vault is empty')).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await expectNoSeriousA11y(page);

    // Masked Aadhaar needs an explicit attestation before the upload button works.
    await page.getByLabel('Document type').selectOption('AADHAAR_MASKED');
    await expect(page.getByText(/We never store a full Aadhaar number/).first()).toBeVisible();
    await page.setInputFiles('#vault-file', pdf('aadhaar'));
    await expect(page.getByRole('button', { name: 'Upload to vault' })).toBeDisabled();
    await page.getByLabel(/first 8 digits of the Aadhaar number are hidden/).check();
    await expect(page.getByRole('button', { name: 'Upload to vault' })).toBeEnabled();
    expect(await noHorizontalScroll(page)).toBe(true);
    await expectNoSeriousA11y(page);

    // A salary slip.
    await page.getByLabel('Document type').selectOption('SALARY_SLIP');
    await page.getByLabel('Label (optional)').fill('Sep slip');
    const slip = pdf('slip');
    await page.setInputFiles('#vault-file', slip);
    await page.getByRole('button', { name: 'Upload to vault' }).click();
    const card = page.getByRole('listitem').filter({ hasText: 'Sep slip' });
    await expect(card).toContainText('Salary slip');
    await expect(card).toContainText('Active');

    // The same bytes again are recognised, not stored twice.
    await page.setInputFiles('#vault-file', slip);
    await page.getByRole('button', { name: 'Upload to vault' }).click();
    await expect(page.getByText(/already have this file in your vault/)).toBeVisible();
    await expect(page.getByRole('listitem').filter({ hasText: 'Salary slip' })).toHaveCount(1);

    // Extraction: consent, simulated badge, nothing used until confirmed.
    await card.getByRole('button', { name: /Read values from Salary slip/ }).click();
    const dlg = page.getByRole('dialog', { name: 'Check the values we read' });
    await dlg.getByLabel(/I have read this and I agree/).check();
    await dlg.getByRole('button', { name: 'Agree and continue' }).click();
    await dlg.getByRole('button', { name: 'Read this document' }).click();
    await expect(dlg.getByTestId('simulated-extraction-badge')).toBeVisible();
    await expect(dlg.getByText('Waiting for your check')).toBeVisible();
    await expect(dlg.getByLabel('Net monthly pay')).toBeVisible();
    await expect(dlg.getByRole('button', { name: 'Prepare for the eligibility form' })).toHaveCount(
      0,
    ); // never before confirming
    await expectNoSeriousA11y(page);
    expect(await noHorizontalScroll(page)).toBe(true);
    await dlg.getByLabel('Net monthly pay').fill('61000');
    await dlg.getByRole('button', { name: 'Save my corrections' }).click();
    await expect(dlg.getByText('Corrected by you')).toBeVisible();
    await expect(dlg.getByText(/Net monthly pay: ₹\s?61,000/)).toBeVisible();
    await dlg.getByRole('button', { name: 'Prepare for the eligibility form' }).click();
    await expect(dlg.getByRole('status').filter({ hasText: 'Net monthly income' })).toBeVisible();
    await page.keyboard.press('Escape');

    // Share into the application with consent; staff-facing copy is in the application; then withdraw.
    await page.goto(`/account/applications/${appId}`);
    const share = page.getByRole('region', { name: 'Documents from your vault' });
    await expect(share).toContainText('Nothing shared yet');
    await share.getByRole('button', { name: 'Share from vault' }).click();
    const sd = page.getByRole('dialog', { name: 'Share a document from your vault' });
    await sd.getByLabel(/Salary slip/).check();
    await expect(sd.getByRole('button', { name: 'Share document' })).toBeDisabled();
    await sd.getByLabel('I agree to share this document with this application.').check();
    await expectNoSeriousA11y(page);
    await sd.getByRole('button', { name: 'Share document' }).click();
    await expect(share).toContainText('Salary slip');
    expect(await noHorizontalScroll(page)).toBe(true);
    await share.getByRole('button', { name: /Withdraw Salary slip/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Withdraw', exact: true }).click();
    await expect(share).toContainText('Nothing shared yet');

    // Delete from the vault.
    await page.goto('/account/vault');
    await card.getByRole('button', { name: 'Delete Salary slip' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Delete document' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Sep slip' })).toHaveCount(0);
  });

  test('co-applicant consent through the invitation link, and employer verification decided by staff (320px, axe)', async ({
    page,
    browser,
  }) => {
    test.setTimeout(150_000);
    ensureStaff(STAFF);
    await page.setViewportSize({ width: 320, height: 800 });
    const mobile = await customerLogin(page);
    const appId = makeApplication(mobile);

    await page.goto(`/account/applications/${appId}/journey`);
    const co = page.getByRole('region', { name: 'Co-applicant' });
    await expect(co).toContainText('No co-applicant added');
    await co.getByRole('button', { name: 'Add co-applicant' }).click();
    const dlg = page.getByRole('dialog', { name: 'Add a co-applicant' });
    await dlg.getByLabel('Full name').fill('Meera Sharma');
    await dlg.getByLabel('Mobile number').fill('123');
    await expect(dlg.getByText('Enter a 10-digit Indian mobile number')).toBeVisible();
    await dlg.getByLabel('Mobile number').fill('9811100001');
    await dlg.getByLabel(/Their monthly income/).selectOption('50K_1L');
    await expectNoSeriousA11y(page);
    await dlg.getByRole('button', { name: 'Add co-applicant' }).click();
    await expect(co).toContainText('Waiting for their consent');
    await expect(co).toContainText('******0001');
    await expect(co).not.toContainText('9811100001');
    const link = await co.getByLabel('Invitation link', { exact: true }).inputValue();
    expect(link).toMatch(/\/co-applicant\/respond#t=/);

    // The co-applicant answers for themselves in a fresh, signed-out browser context.
    const ctx = await browser.newContext({ viewport: { width: 320, height: 800 } });
    const other = await ctx.newPage();
    await other.goto(new URL(link).pathname + new URL(link).hash);
    await expect(
      other.getByRole('heading', { level: 1, name: 'Co-applicant invitation' }),
    ).toBeVisible();
    await expect(other.getByText(/Consent \(version \d+\)/)).toBeVisible();
    expect(await noHorizontalScroll(other)).toBe(true);
    await expectNoSeriousA11y(other);
    await other.getByLabel(/I have read this and I agree/).check();
    await other.getByRole('button', { name: 'I agree' }).click();
    await expect(other.getByRole('status')).toContainText('Your consent is recorded');
    await other.reload();
    await expect(other.getByRole('alert')).toContainText('not valid'); // single use, and the fragment was cleared
    await ctx.close();

    await page.reload();
    await expect(co).toContainText('Consent given');
    await expect(co).toContainText(/Co-applicant income you can add in the eligibility check/);

    // Employer verification: customer submits.
    const emp = page.getByRole('region', { name: 'Employer verification' });
    await emp.getByLabel('Employer name').fill('Acme Pvt Ltd');
    await emp.getByRole('button', { name: 'Send for verification' }).click();
    await expect(emp).toContainText('Waiting for our team');
    expect(await noHorizontalScroll(page)).toBe(true);
    await expectNoSeriousA11y(page);

    // Staff review it in the queue.
    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const staff = await sctx.newPage();
    await staffLogin(staff, STAFF);
    await staff.goto('/admin/employer-verification');
    await expect(
      staff.getByRole('heading', { level: 1, name: 'Employer verification' }),
    ).toBeVisible();
    await expectNoSeriousA11y(staff);
    await staff.getByRole('button', { name: 'Review Acme Pvt Ltd' }).first().click();
    const d = staff.getByRole('dialog', { name: 'Employer verification' });
    await d.getByLabel('Decision').selectOption('VERIFIED');
    await expect(d.getByRole('button', { name: 'Save decision' })).toBeDisabled(); // evidence required
    await d.getByLabel('Evidence reference').fill('call-log-2026-1108');
    await d.getByLabel(/Message to the customer/).fill('Confirmed with HR');
    await d.getByRole('button', { name: 'Save decision' }).click();
    await expect(staff.getByRole('button', { name: 'Review Acme Pvt Ltd' })).toHaveCount(0);
    await sctx.close();

    await page.reload();
    await expect(emp).toContainText('Verified');
    await expect(emp).toContainText('Confirmed with HR');
  });

  test('admin vault page shows metadata only', async ({ page, browser }) => {
    test.setTimeout(90_000);
    ensureStaff(STAFF);
    await page.setViewportSize({ width: 320, height: 800 });
    await customerLogin(page);
    await page.goto('/account/vault');
    await page.getByLabel('Label (optional)').fill('Very private label');
    await page.setInputFiles('#vault-file', pdf('meta'));
    await page.getByRole('button', { name: 'Upload to vault' }).click();
    await expect(page.getByText('Very private label')).toBeVisible();

    const sctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const staff = await sctx.newPage();
    await staffLogin(staff, STAFF);
    await staff.goto('/admin/vault');
    await expect(staff.getByRole('heading', { level: 1, name: 'Document vault' })).toBeVisible();
    await expect(
      staff.getByRole('table', { name: 'Vault documents' }).or(staff.getByRole('table')).first(),
    ).toBeVisible();
    await expect(staff.getByText(/vdoc_/).first()).toBeVisible();
    await expect(staff.getByText('Very private label')).toHaveCount(0);
    await expect(staff.getByText('meta.pdf')).toHaveCount(0);
    await expectNoSeriousA11y(staff);
    await sctx.close();
  });

  test('public co-applicant page: invalid link state is accessible with no horizontal scroll at 320px', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto('/co-applicant/respond');
    await expect(page.getByRole('alert')).toContainText('not valid');
    expect(await noHorizontalScroll(page)).toBe(true);
    await expectNoSeriousA11y(page);
  });
});
