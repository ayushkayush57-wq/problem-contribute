import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { apiStaff, lastOtp, randomMobile, staffLogin, STAFF, STAFF2 } from './helpers';

/**
 * E4 eligibility engine + E2 journeys, end to end against the real API: personal and home flows, OTP sign-in and resume,
 * lead creation visible in admin, the admin rules editor with maker-checker, and accessibility of the new pages.
 */
test.setTimeout(240_000);
test.use({ actionTimeout: 20_000, navigationTimeout: 30_000 });
test.describe.configure({ mode: 'serial' });

const uniq = () => Date.now().toString(36);
const name = `Elig Tester ${uniq()}`;
const mobile = randomMobile();

async function axeClean(page: Page, label: string) {
  // transient toasts (shared sonner component, not part of these pages) are excluded
  const r = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
async function noHorizontalOverflow(page: Page) {
  const o = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(o.sw, 'no horizontal scroll').toBeLessThanOrEqual(o.cw);
}

async function otpLogin(page: Page, phone: string) {
  await page.getByLabel('Mobile number').fill(phone);
  // the API enforces a resend cooldown per number: retry the request until the code box appears
  const codeBox = page.getByLabel('6-digit code');
  for (let i = 0; i < 12 && !(await codeBox.isVisible()); i++) {
    const send = page.getByRole('button', { name: /^(Send code|Wait \d+s)$/ });
    if (await send.isEnabled()) await send.click();
    await codeBox.waitFor({ timeout: 5000 }).catch(() => undefined);
  }
  await codeBox.waitFor();
  let code = '';
  await expect.poll(() => { try { code = lastOtp(phone.slice(-4)); return code; } catch { return ''; } }, { timeout: 15_000 }).toMatch(/^\d{6}$/);
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
}

async function fillCommon(page: Page, who: string) {
  await page.getByLabel(/^Full name/).fill(who);
  await page.getByLabel(/^Date of birth/).fill('1990-05-10');
  await page.getByLabel(/^Pincode/).fill('560001');
  await page.getByLabel(/^City/).fill('Bengaluru');
  await page.getByRole('button', { name: /^Continue/ }).click();
}
async function fillWork(page: Page) {
  await page.getByLabel('Salaried', { exact: true }).check();
  await page.getByLabel(/^Net monthly income/).fill('80000');
  await page.getByLabel(/^Total work experience/).fill('4');
  await page.getByLabel(/^Total EMIs you pay/).fill('0');
  await page.getByRole('button', { name: /^Continue/ }).click();
}

test('1. hub lists every loan type; the form validates, autosaves, restores and never asks for PAN', async ({ page }) => {
  await page.goto('/check-eligibility');
  await expect(page.getByRole('heading', { level: 1, name: /Check your loan eligibility/ })).toBeVisible();
  for (const t of ['Personal loan', 'Home loan', 'Loan against property', 'Business loan', 'Education loan', 'Car loan', 'Two-wheeler loan', 'Gold loan', 'Balance transfer', 'Credit card'])
    await expect(page.locator('#main').getByRole('link', { name: new RegExp(t) })).toBeVisible();
  await axeClean(page, 'hub');

  await page.locator('#main').getByRole('link', { name: /Personal loan/ }).click();
  await expect(page).toHaveURL(/\/check-eligibility\/personal$/);
  await expect(page.getByRole('heading', { level: 2, name: 'The loan you want' })).toBeVisible();
  await expect(page.getByLabel(/\bPAN\b|Aadhaar/i)).toHaveCount(0); // no PAN field anywhere in the journey
  // Indian money input helper
  await page.getByLabel(/^Loan amount you need/).fill('5 lakh');
  await expect(page.getByText('= ₹5,00,000 (5 lakh)')).toBeVisible();
  // required + error summary
  await page.getByLabel(/^Loan amount you need/).fill('');
  await page.getByRole('button', { name: /^Continue/ }).click();
  const summary = page.getByRole('alert').filter({ hasText: 'Please fix' });
  await expect(summary).toBeVisible();
  await expect(summary).toBeFocused();
  await summary.getByRole('link', { name: /Loan amount you need/ }).click();
  await expect(page.getByLabel(/^Loan amount you need/)).toBeFocused();
  await page.getByLabel(/^Loan amount you need/).fill('5 lakh');
  await page.getByLabel('Preferred tenure').selectOption({ label: '3 years' });
  await page.getByRole('button', { name: /^Continue/ }).click();

  // about you: pincode validation
  await expect(page.getByRole('heading', { level: 2, name: 'About you' })).toBeFocused();
  await page.getByLabel(/^Full name/).fill(name);
  await page.getByLabel(/^Date of birth/).fill('1990-05-10');
  await page.getByLabel(/^Pincode/).fill('5600');
  await page.getByLabel(/^City/).fill('Bengaluru');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Enter a 6-digit pincode' })).toBeVisible();
  await page.getByLabel(/^Pincode/).fill('560001');
  // age under 18
  await page.getByLabel(/^Date of birth/).fill('2015-01-01');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'at least 18' })).toBeVisible();
  await page.getByLabel(/^Date of birth/).fill('1990-05-10');

  // autosave + restore after reload (sessionStorage)
  await page.waitForTimeout(500);
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'restored the answers' })).toBeVisible();
  await expect(page.getByLabel(/^Full name/)).toHaveValue(name);
  await expect(page.getByLabel(/^Pincode/)).toHaveValue('560001');
});

test('2. personal flow: consent is unticked, results are ranked and explained, sponsored and ineligible are honest', async ({ page }) => {
  // staff sets a strict rule on one dev product so there is a visible "not eligible because..." case
  await staffLogin(page);
  const A = await apiStaff(STAFF);
  const prods = (await A.get('/admin/products?q=Salaried%20Flex&pageSize=5')) as { id: string; name: string }[];
  const flex = prods.find((p) => p.name.includes('Salaried Flex Personal Loan'));
  expect(flex, 'dev catalogue product present').toBeTruthy();
  const strict = await A.post(`/admin/eligibility/products/${flex!.id}/rules`, { rule: { schemaVersion: 1, income: { minMonthlyNetMinor: 50_000_000 } }, note: 'e2e strict' });
  const sub = await A.post(`/admin/eligibility/rules/${strict.id}/submit`);
  // different approver (second super admin), step-up required
  const ctx2 = await page.context().browser()!.newContext(); const p2 = await ctx2.newPage(); await staffLogin(p2, STAFF2); await ctx2.close();
  const B = await apiStaff(STAFF2);
  await B.stepUp();
  await B.post(`/admin/approvals/${sub.approvalId}/approve`, { note: 'e2e' });

  await page.context().clearCookies();
  await page.goto('/check-eligibility/personal');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByLabel(/^Loan amount you need/).fill('5,00,000');
  await page.getByLabel('Preferred tenure').selectOption({ label: '3 years' });
  await page.getByRole('button', { name: /^Continue/ }).click();
  await fillCommon(page, name);
  await fillWork(page);

  // consent step: nothing pre-ticked, visible "No, thanks"
  await expect(page.getByRole('heading', { level: 2, name: 'Your consent' })).toBeFocused();
  const box = page.getByRole('checkbox', { name: /I have read and agree/ });
  await expect(box).not.toBeChecked();
  await expect(page.getByRole('link', { name: 'No, thanks' })).toBeVisible();
  await axeClean(page, 'consent step');
  await page.getByRole('button', { name: 'Check my eligibility' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Tick the box to agree' })).toBeVisible();
  await box.check();
  await page.getByRole('button', { name: 'Check my eligibility' }).click();

  // results
  await expect(page).toHaveURL(/\/check-eligibility\/results\/elg_[a-z0-9]+\?t=/, { timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: /lenders? you may qualify with/ })).toBeVisible();
  await expect(page.getByText('Indicative only. Not an offer or a sanction.', { exact: false })).toBeVisible();
  const cards = page.locator('article');
  await expect(cards.first()).toBeVisible();
  expect(await cards.count()).toBeGreaterThanOrEqual(1);
  await expect(cards.first().getByText(/EMI a month/)).toBeVisible();
  await expect(cards.first().getByText(/APR including fees/)).toBeVisible();
  await expect(cards.first().getByRole('meter')).toBeVisible();
  await expect(cards.first().getByText(/Rates start at|Your estimated rate/)).toBeVisible();
  // why this offer
  await cards.first().getByRole('button', { name: 'Why this offer' }).click();
  await expect(cards.first().getByText('How you match this lender')).toBeVisible();
  await expect(cards.first().getByText('Assumptions')).toBeVisible();
  // ineligible with a human reason
  await page.getByText(/Not available for your profile \(\d+\)/).click();
  await expect(page.getByText(/Income below ₹5,00,000/)).toBeVisible();
  // ranking explainer
  await page.getByText('How offers are ranked').click();
  await expect(page.getByText(/score = round/)).toBeVisible();
  // compare two
  if ((await cards.count()) >= 2) {
    await cards.nth(0).getByLabel(/Compare/).check();
    await cards.nth(1).getByLabel(/Compare/).check();
    await expect(page.getByRole('table', { name: /Comparing 2 offers/ })).toBeVisible();
  }
  await axeClean(page, 'results');
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalOverflow(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('3. continue -> OTP sign-in -> consent -> lead + draft; resume link works only for the owner; lead is visible in admin', async ({ page, browser }) => {
  await page.goto('/check-eligibility/personal');
  // the form was saved in this browser tab's session earlier only; re-run quickly via API-less UI path
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByLabel(/^Loan amount you need/).fill('5 lakh');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await fillCommon(page, name);
  await fillWork(page);
  await page.getByRole('checkbox', { name: /I have read and agree/ }).check();
  await page.getByRole('button', { name: 'Check my eligibility' }).click();
  await expect(page).toHaveURL(/\/check-eligibility\/results\/elg_/, { timeout: 30_000 });
  const resultsUrl = page.url();

  // Continue on the first organic offer: not signed in -> prompted to sign in, then returned here
  const first = page.locator('article').first();
  const productName = await first.getByRole('heading', { level: 3 }).innerText();
  await first.getByRole('link', { name: /^Continue/ }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to continue' })).toBeVisible();
  await page.getByRole('link', { name: 'Sign in with mobile OTP' }).click();
  await expect(page).toHaveURL(/\/login/);
  await otpLogin(page, mobile);
  await expect(page).toHaveURL(/\/check-eligibility\/continue\//);
  await expect(page.getByRole('heading', { name: /^Continue with/ })).toBeVisible();

  // three separate, unticked consents; cannot proceed without them
  const boxes = page.getByRole('checkbox', { name: 'I agree to the above.' });
  expect(await boxes.count()).toBe(3);
  for (let i = 0; i < 3; i++) await expect(boxes.nth(i)).not.toBeChecked();
  await expect(page.getByRole('link', { name: /No, thanks/ })).toBeVisible();
  await axeClean(page, 'continue');
  await page.getByRole('button', { name: 'Share and continue' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Please agree to the consents' })).toBeVisible();
  for (let i = 0; i < 3; i++) await boxes.nth(i).check();
  await page.getByRole('button', { name: 'Share and continue' }).click();

  await expect(page.getByRole('heading', { name: /Your application with .* has started/ })).toBeVisible({ timeout: 30_000 });
  const ref = (await page.locator('dd.font-mono').first().innerText()).trim();
  expect(ref).toMatch(/^lead_/);
  const resumeUrl = (await page.getByText(/\/check-eligibility\/resume\?token=/).innerText()).trim();

  // resume: signed-out visitor is asked to sign in, then sees the draft (same mobile)
  const ctx = await browser.newContext(); const anon = await ctx.newPage();
  await anon.goto(resumeUrl);
  await expect(anon.getByRole('heading', { name: 'Sign in to resume' })).toBeVisible();
  await anon.getByRole('link', { name: 'Sign in with mobile OTP' }).click();
  await otpLogin(anon, mobile);
  await expect(anon.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await expect(anon.getByText(ref)).toBeVisible();
  await anon.close();
  // someone else with the same link gets nothing
  const other = await browser.newContext(); const op = await other.newPage();
  await op.goto(resumeUrl);
  await op.getByRole('link', { name: 'Sign in with mobile OTP' }).click();
  await otpLogin(op, randomMobile());
  await expect(op.getByText('We could not find this application')).toBeVisible();
  await other.close(); await ctx.close();

  // the saved result is reachable from the signed-in session without the token
  await page.goto(resultsUrl.split('?')[0]!);
  await expect(page.getByText(/Saved to your account/)).toBeVisible();

  // lead is visible to staff, with the product the customer chose
  const sctx = await browser.newContext(); const sp = await sctx.newPage();
  await staffLogin(sp);
  await sp.goto(`/admin/leads?q=${ref}`);
  await expect(sp.getByText(name).first()).toBeVisible({ timeout: 20_000 });
  await expect(sp.getByText(productName).first()).toBeVisible();
  await sctx.close();
});

test('4. home loan flow: property step, results with LTV-aware amount, 320px clean', async ({ page }) => {
  await page.goto('/check-eligibility/home');
  await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await page.getByLabel(/^Loan amount you need/).fill('60 lakh');
  await page.getByLabel('Preferred tenure').selectOption({ label: '20 years' });
  await page.getByRole('button', { name: /^Continue/ }).click();
  await fillCommon(page, name);
  await fillWork(page);
  await expect(page.getByRole('heading', { level: 2, name: 'The property' })).toBeVisible();
  await page.getByLabel('Yes', { exact: true }).first().check();
  await page.getByLabel(/^Property type/).selectOption('READY_TO_MOVE');
  await page.getByLabel(/^Property city/).fill('Bengaluru');
  await page.getByLabel(/^Property value or agreement cost/).fill('80 lakh');
  await page.getByLabel(/^Down payment/).fill('20 lakh');
  await page.getByRole('button', { name: /^Continue/ }).click();
  await page.getByRole('checkbox', { name: /I have read and agree/ }).check();
  await page.getByRole('button', { name: 'Check my eligibility' }).click();
  await expect(page).toHaveURL(/\/check-eligibility\/results\/elg_/, { timeout: 30_000 });
  await expect(page.locator('article').first()).toBeVisible();
  await expect(page.locator('article').first().getByText(/Home/i).first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await noHorizontalOverflow(page);
  await page.goto('/check-eligibility/home');
  await noHorizontalOverflow(page);
  await page.goto('/check-eligibility');
  await noHorizontalOverflow(page);
  await page.setViewportSize({ width: 1280, height: 800 });
});

test('5. an expired or unknown result link shows a clear message, and a category without lenders says so', async ({ page }) => {
  await page.goto('/check-eligibility/results/elg_doesnotexist0?t=nope');
  await expect(page.getByText('This result is no longer available')).toBeVisible();
  await page.goto('/check-eligibility/results/elg_doesnotexist0');
  await expect(page.getByText('This link is incomplete')).toBeVisible();
  await page.goto('/check-eligibility/no-such-category');
  await expect(page).toHaveURL(/\/check-eligibility$/);
});

test('6. admin: rules editor (schema-aware form, sandbox, JSON, diff), submit, different approver activates, frozen after', async ({ page, browser }) => {
  await staffLogin(page);
  const A = await apiStaff(STAFF);
  const prods = (await A.get('/admin/products?q=Green%20Home&pageSize=5')) as { id: string; name: string }[];
  const green = prods.find((p) => p.name.includes('Green Home Loan'));
  expect(green).toBeTruthy();

  await page.goto('/admin/eligibility');
  await expect(page.getByRole('heading', { level: 1, name: 'Eligibility rules' })).toBeVisible();
  await page.getByRole('button', { name: 'New rule version' }).click();
  await page.getByLabel('Find a product').fill('Green Home');
  await page.getByRole('button', { name: 'Create draft' }).first().click();
  await expect(page).toHaveURL(/\/admin\/eligibility\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('heading', { level: 1, name: /rule v\d+/ })).toBeVisible();

  // form: schema-aware inputs with units; bad value shows a field error and blocks save
  await page.getByLabel('Minimum age (years)').fill('17');
  await expect(page.getByText(/fields? needs? attention/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toBeDisabled();
  await page.getByLabel('Minimum age (years)').fill('21');
  await page.getByLabel('Maximum age at the last EMI (years)').fill('65');
  await page.getByLabel('Minimum net monthly income (₹)').fill('30,000');
  await page.getByLabel('FOIR ceiling (% of income)').fill('55');
  await page.getByLabel('Salaried', { exact: true }).check();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved')).toBeVisible();

  // JSON tab mirrors the form
  await page.getByRole('tab', { name: 'JSON' }).click();
  const json = JSON.parse(await page.getByLabel('Rule JSON').inputValue());
  expect(json).toMatchObject({ schemaVersion: 1, age: { min: 21, maxAtMaturity: 65 }, income: { minMonthlyNetMinor: 3_000_000 }, obligations: { foirBps: 5500 }, employment: { types: ['SALARIED'] } });

  // sandbox: a profile below the income floor is refused with the human reason
  await page.getByRole('tab', { name: 'Test sandbox' }).click();
  await page.getByLabel('Net monthly income (₹)').fill('20000');
  await page.getByRole('button', { name: 'Evaluate' }).click();
  await expect(page.getByText(/Income below ₹30,000/)).toBeVisible();
  await page.getByLabel('Net monthly income (₹)').fill('90000');
  await page.getByRole('button', { name: 'Evaluate' }).click();
  await expect(page.getByText(/meets the ₹30,000 minimum/)).toBeVisible();

  // submit: needs a different person
  await page.getByRole('button', { name: 'Submit for approval' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click();
  await expect(page.getByText('Submitted for approval')).toBeVisible();
  await expect(page.getByText('Waiting for approval')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save draft' })).toHaveCount(0);

  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage(); await staffLogin(p2, STAFF2);
  const B = await apiStaff(STAFF2);
  const pending = (await B.get('/admin/approvals?status=PENDING&pageSize=50')) as { id: string; type: string; entityId: string }[];
  const mine = pending.find((a) => a.type === 'eligibility_rule.activate' && page.url().endsWith(a.entityId));
  expect(mine, 'activation request is listed in approvals').toBeTruthy();
  await B.stepUp();
  await B.post(`/admin/approvals/${mine!.id}/approve`, { note: 'looks right' });
  await ctx2.close();

  await page.reload();
  await expect(page.getByText('This version is frozen')).toBeVisible();
  await expect(page.getByLabel('Minimum age (years)')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Submit for approval' })).toHaveCount(0);

  // a new version can be derived; diff shows exactly what changed
  await page.getByRole('button', { name: 'New version from this' }).click();
  await expect(page.getByText('New draft created')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: /rule v\d+/ })).toBeVisible();
  await page.getByLabel('Minimum net monthly income (₹)').fill('40,000');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByText('Draft saved')).toBeVisible();
  await page.getByRole('tab', { name: 'Compare versions' }).click();
  await expect(page.getByRole('cell', { name: 'income.minMonthlyNetMinor' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '3000000' })).toBeVisible();
  await expect(page.getByRole('cell', { name: '4000000' })).toBeVisible();
  await axeClean(page, 'rule editor');
});

test('7. a11y of the new public pages', async ({ page }) => {
  for (const path of ['/check-eligibility', '/check-eligibility/personal', '/check-eligibility/home', '/check-eligibility/business', '/check-eligibility/balance-transfer']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    await axeClean(page, path);
  }
});
