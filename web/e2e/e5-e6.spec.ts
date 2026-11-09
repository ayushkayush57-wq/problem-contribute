import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { customerLogin, lastOtp, randomMobile } from './helpers';

const root = resolve(import.meta.dirname, '../..');

/** Open application for the customer, created through the backend's own dev script (set-up only). */
function makeApplication(mobile: string): string {
  const out = execFileSync('pnpm', ['-s', 'exec', 'ts-node', 'scripts/dev-make-application.ts', mobile], { cwd: root, env: { ...process.env }, stdio: 'pipe' }).toString().trim().split('\n');
  const id = out.at(-1)!.trim();
  expect(id).toMatch(/^app_/);
  return id;
}

async function expectNoSeriousA11y(page: Page) {
  // Toasts (sonner) are app-wide chrome shared with every page and are not part of what is audited here.
  const r = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
const noHorizontalScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe('E5 credit score', () => {
  test.beforeEach(() => { expect.configure({ timeout: 15_000 }); });
  test('public landing explains the soft pull and starts the consent flow after OTP login', async ({ page }) => {
    await page.goto('/credit-score');
    await expect(page.getByRole('heading', { level: 1, name: /Check your credit score for free/ })).toBeVisible();
    await expect(page.getByText(/soft enquiry/i).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /What affects a credit score/ })).toBeVisible();
    await expect(page.getByText('Payment history').first()).toBeVisible(); // weights come from the public API
    await expect(page.getByRole('heading', { name: /How to dispute it/i })).toBeVisible();
    await page.getByRole('link', { name: /Verify my mobile and check my score/ }).first().click();
    await expect(page).toHaveURL(/\/login/);
    const mobile = randomMobile();
    await page.getByLabel('Mobile number').fill(mobile);
    await page.getByRole('button', { name: 'Send code' }).click();
    await page.getByLabel('6-digit code').waitFor();
    let code = '';
    await expect.poll(() => { try { code = lastOtp(mobile.slice(-4)); return code; } catch { return ''; } }, { timeout: 10_000 }).toMatch(/^\d{6}$/);
    await page.getByLabel('6-digit code').fill(code);
    await page.getByRole('button', { name: 'Verify and sign in' }).click();
    await expect(page).toHaveURL(/\/account\/credit/);
    await expect(page.getByRole('heading', { name: /Check your credit score for free/ })).toBeVisible();
  });

  test('consent (decline, then agree) -> simulated report -> simulator, plan, printable report -> withdraw', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await customerLogin(page);
    await page.goto('/account');
    await page.getByRole('link', { name: 'Check my credit score' }).click();
    await expect(page).toHaveURL(/\/account\/credit$/);

    // Consent screen: simulated badge, versioned text, explicit checkbox, decline path.
    await expect(page.getByTestId('simulated-badge')).toBeVisible();
    await expect(page.getByText(/Consent \(version \d+\)/)).toBeVisible();
    const agree = page.getByRole('button', { name: 'Agree and continue' });
    await expect(agree).toBeDisabled();
    await page.getByRole('button', { name: 'No thanks' }).click();
    await expect(page.getByText(/You declined earlier. Nothing was fetched/)).toBeVisible();
    await expectNoSeriousA11y(page);
    expect(await noHorizontalScroll(page)).toBe(true);

    await page.getByLabel(/I have read the above and I agree/).check();
    await agree.click();

    // Pull form validates, then the report renders with the Simulated data badge and a masked PAN.
    await expect(page.getByRole('heading', { name: 'Get your report' })).toBeVisible();
    await page.getByLabel(/^PAN/).fill('bad');
    await page.getByLabel('Date of birth').fill('1990-04-12');
    await page.getByRole('button', { name: 'Get my free credit report' }).click();
    await expect(page.getByText(/Enter a valid PAN/)).toBeVisible();
    await page.getByLabel(/^PAN/).fill('abcde1234f');
    await page.getByLabel(/^Full name as on PAN/).fill('Asha Kumar');
    await page.getByRole('button', { name: 'Get my free credit report' }).click();
    await expect(page.getByRole('img', { name: /Credit score \d+ out of 900/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('simulated-badge').first()).toBeVisible();
    await expect(page.getByText(/PAN ABCxxxx34F/)).toBeVisible();
    await expect(page.getByText('ABCDE1234F')).toHaveCount(0);
    for (const h of ['Score bands', 'What affects your score', 'Accounts and enquiries', 'Payment history', 'Score history', 'What if? Score simulator', 'Your improvement plan', 'Alerts']) {
      await expect(page.getByRole('heading', { name: h })).toBeVisible();
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await expectNoSeriousA11y(page);

    // Simulator: an estimate, clearly labelled.
    await page.getByLabel(/New credit applications/).fill('2');
    await expect(page.getByText('Estimated score')).toBeVisible();
    await expect(page.getByText('Estimate', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/not your bureau’s algorithm/).first()).toBeVisible();

    // Plan reminder (if the profile has actions).
    const remind = page.getByRole('button', { name: /Remind me in/ }).first();
    if (await remind.count()) { await remind.click(); await expect(page.getByText(/We will remind you in/)).toBeVisible(); }

    // Printable report hides the account chrome when printing.
    await page.getByRole('link', { name: 'View printable report' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Credit report summary' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
    await page.emulateMedia({ media: 'print' });
    await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeHidden();
    await page.emulateMedia({ media: 'screen' });
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.getByRole('link', { name: 'Back', exact: true }).click();

    // Withdraw: confirm dialog, data deleted, back to the consent screen.
    await page.getByRole('button', { name: 'Withdraw consent' }).click();
    await page.getByRole('button', { name: 'Withdraw and delete' }).click();
    await expect(page.getByRole('heading', { name: /Check your credit score for free/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /Credit score \d+ out of 900/ })).toHaveCount(0);
  });
});

test.describe('E6 application journey', () => {
  test.beforeEach(() => { expect.configure({ timeout: 15_000 }); });
  test('KYC, DigiLocker, video KYC, bank, Account Aggregator, e-sign and e-mandate through simulated providers', async ({ page }) => {
    test.setTimeout(120_000);
    const mobile = await customerLogin(page);
    const appId = makeApplication(mobile);
    await page.goto('/account/applications');
    await page.getByRole('link', { name: /Verification, e-Sign and mandate steps/ }).first().click();
    await expect(page).toHaveURL(new RegExp(`/account/applications/${appId}/journey$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Verification and signing' })).toBeVisible();
    const region = (name: string | RegExp) => page.getByRole('region', { name });
    const checklist = region(/Your checklist/);
    await expect(checklist).toContainText('0 of 7 done');
    await expectNoSeriousA11y(page);

    // PAN (consent first, then masked result only)
    const pan = region('PAN verification');
    await pan.getByLabel(/I have read this and I agree/).check();
    await pan.getByRole('button', { name: 'Agree and continue' }).click();
    await pan.getByLabel(/^PAN/).fill('ABCDE1234F');
    await pan.getByLabel('Full name as on PAN').fill('Asha Kumar');
    await pan.getByRole('button', { name: 'Verify PAN' }).click();
    await expect(pan).toContainText('ABCxxxx34F');
    await expect(page.getByText('ABCDE1234F')).toHaveCount(0);

    // DigiLocker: simulated redirect and return
    await region('DigiLocker documents').getByRole('button', { name: 'Continue with DigiLocker' }).click();
    await expect(page).toHaveURL(/simulated-provider/);
    await expect(page.getByText('Simulated data').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: /DigiLocker \(simulated\)/ })).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(page).toHaveURL(new RegExp(`/account/applications/${appId}/journey$`));
    await expect(region('DigiLocker documents')).toContainText(/Aadhaar xxxx xxxx \d{4}/);

    // Video KYC placeholder session
    await region('Video KYC').getByRole('button', { name: 'Start video KYC' }).click();
    await expect(page.getByRole('heading', { name: /Video KYC session \(placeholder\)/ })).toBeVisible();
    await expect(page.getByRole('img', { name: /Placeholder for the live video session/ })).toBeVisible();
    await page.getByRole('button', { name: 'Finish session successfully' }).click();
    await expect(region('Video KYC').getByText('Done', { exact: true })).toBeVisible();

    // Bank penny-drop
    const bank = region('Bank account verification');
    await bank.getByLabel('Account number').fill('123456789012');
    await bank.getByLabel('IFSC').fill('HDFC0001234');
    await bank.getByRole('button', { name: 'Verify' }).click();
    await expect(bank).toContainText('xxxx9012');
    await expect(page.getByText('123456789012')).toHaveCount(0);

    // Account Aggregator: its own consent, simulated approval, derived figures only
    const aa = region('Bank statements (Account Aggregator)');
    await aa.getByLabel(/I have read this and I agree/).check();
    await aa.getByRole('button', { name: 'Agree and continue' }).click();
    await aa.getByLabel('Your AA handle').fill('asha@onemoney');
    await aa.getByRole('button', { name: 'Request consent' }).click();
    await expect(page.getByRole('heading', { name: /Account Aggregator consent \(simulated\)/ })).toBeVisible();
    await page.getByRole('button', { name: 'Approve' }).click();
    await expect(aa.getByRole('term').filter({ hasText: 'Average monthly income' })).toBeVisible();
    await expect(aa).toContainText('EMI to income (FOIR)');
    await expect(aa).toContainText('Bounced payments');

    // e-Sign
    await region('e-Sign agreement').getByRole('button', { name: 'Review and e-Sign' }).click();
    await expect(page.getByRole('heading', { name: /e-Sign \(simulated\)/ })).toBeVisible();
    await page.getByRole('button', { name: 'Sign document' }).click();
    await expect(region('e-Sign agreement')).toContainText('Signed');

    // e-Mandate (bank already verified, so no bank fields)
    const md = region(/Repayment mandate/);
    await md.getByRole('button', { name: 'Set up mandate' }).click();
    await expect(page.getByRole('heading', { name: /e-Mandate authorisation \(simulated\)/ })).toBeVisible();
    await page.getByRole('button', { name: 'Authorise mandate' }).click();
    await expect(md).toContainText('Active');
    await expect(md).toContainText('xxxx9012');

    await expect(checklist).toContainText('7 of 7 done');
    await expectNoSeriousA11y(page);
    await page.setViewportSize({ width: 320, height: 800 });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('another customer cannot open someone else’s application journey; bad simulated links are refused', async ({ page, browser }) => {
    const m1 = await customerLogin(page);
    const appId = makeApplication(m1);
    const other = await browser.newContext(); const op = await other.newPage();
    await customerLogin(op);
    await op.goto(`/account/applications/${appId}/journey`);
    await expect(op.getByText(/could not find that application/)).toBeVisible();
    await op.goto('/account/simulated-provider?kind=digilocker&ref=sim_dl_x&return=https://evil.example/account/x');
    await expect(op.getByText('This link is not valid.')).toBeVisible();
    await other.close();
  });
});
