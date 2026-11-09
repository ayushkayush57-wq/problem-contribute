import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomMobile, staffLogin, STAFF, STAFF2 } from './helpers';
import { buildWorld, customerLoginAs, enquireApi, staffApi, uniq, type Api, type World } from './crm-helpers';

/**
 * Wave 2 C: policy locker, loan tracker + reminders (customer), advisor workbench and fraud review (staff).
 * Data is created through the real UI/APIs; the only simulated parts are the platform's own simulators.
 */
test.setTimeout(240_000);
test.describe.configure({ mode: 'serial' });

let A: Api; let B: Api; let world: World;
const tag = uniq();

test.beforeAll(async ({ browser }) => {
  test.setTimeout(900_000); // maker-checker world set-up is slow
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  world = await buildWorld(A, B, `wc${tag}`);
});

async function noSeriousA11y(page: Page, label: string) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
async function noHorizontalOverflow(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
}
const isoIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test('customer: policy locker add, details with claim help, mute, reminder rules; a11y and 320px', async ({ page }) => {
  await customerLoginAs(page, randomMobile());
  await page.goto('/account/policies');
  await expect(page.getByRole('heading', { level: 1, name: 'Policy locker' })).toBeVisible();
  await expect(page.getByText('No policies saved yet')).toBeVisible();
  await noSeriousA11y(page, '/account/policies (empty)');
  await noHorizontalOverflow(page);

  await page.getByRole('button', { name: 'Add a policy' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Add a policy' });
  await dlg.getByRole('button', { name: 'Save policy' }).click();
  await expect(dlg.getByText('Enter the insurer name')).toBeVisible(); // inline validation
  await dlg.getByLabel(/^Insurer/).fill('Sample Health Insurer');
  await dlg.getByLabel(/^Policy number/).fill('HLT-2026-7788');
  await dlg.getByLabel(/^Start date/).fill(isoIn(-335));
  await dlg.getByLabel(/^End \/ renewal date/).fill(isoIn(20));
  await dlg.getByLabel(/^Premium \(/).fill('18500');
  await dlg.getByRole('button', { name: 'Save policy' }).click();
  await expect(dlg).toBeHidden();

  const card = page.getByRole('listitem').filter({ hasText: 'Sample Health Insurer' });
  await expect(card.getByText('· Health · ****7788')).toBeVisible();
  await expect(card.getByText('Added by you')).toBeVisible();
  await expect(card.getByText(/Ends in (19|20|21) days/)).toBeVisible();
  await noSeriousA11y(page, '/account/policies (list)');
  await noHorizontalOverflow(page);

  await card.getByRole('button', { name: /Details and claim help/ }).click();
  const side = page.getByRole('dialog', { name: /Sample Health Insurer/ });
  await expect(side.getByText('HLT20267788')).toBeVisible();
  await expect(side.getByRole('heading', { name: 'Health insurance claim' })).toBeVisible();
  await expect(side.getByText(/not advice from your insurer/)).toBeVisible();
  await expect(side.getByText(/do not hold published customer-care details/)).toBeVisible(); // no invented contact data
  await noSeriousA11y(page, '/account/policies (detail)');
  await page.keyboard.press('Escape');

  await card.getByRole('button', { name: /Mute reminders/ }).click();
  await expect(card.getByRole('button', { name: /Reminders muted/ })).toBeVisible();
  await card.getByRole('button', { name: /Reminders muted/ }).click();
  await expect(card.getByRole('button', { name: /Mute reminders/ })).toBeVisible();

  const rule = page.getByRole('group', { name: 'Policy renewal', exact: true });
  await rule.getByLabel('Days before').fill('45, 10');
  await rule.getByLabel('Email').check();
  await rule.getByRole('button', { name: /^Save/ }).click();
  await expect(page.getByText('Policy renewal reminders saved')).toBeVisible();
  await rule.getByLabel('Days before').fill('x');
  await expect(rule.getByRole('alert')).toContainText('whole numbers');
  await expect(rule.getByRole('button', { name: /^Save/ })).toBeDisabled();
  await noHorizontalOverflow(page);
});

test('customer: loan tracker add with validation, EMI reminders section; a11y and 320px', async ({ page }) => {
  await customerLoginAs(page, randomMobile());
  await page.goto('/account/loans');
  await expect(page.getByRole('heading', { level: 1, name: 'Loan tracker' })).toBeVisible();
  await expect(page.getByText('No loans tracked yet')).toBeVisible();
  await noSeriousA11y(page, '/account/loans (empty)');

  await page.getByRole('button', { name: 'Add a loan' }).first().click();
  const dlg = page.getByRole('dialog', { name: 'Add a loan' });
  await dlg.getByLabel(/^Lender/).fill('Sample Bank');
  await dlg.getByLabel(/^Monthly EMI/).fill('15000');
  await dlg.getByLabel(/^EMI due day/).fill('40');
  await dlg.getByRole('button', { name: 'Add loan' }).click();
  await expect(dlg.getByText('Enter a day from 1 to 31')).toBeVisible();
  await dlg.getByLabel(/^EMI due day/).fill('31');
  await dlg.getByLabel(/^Loan account reference/).fill('LN-445566');
  await dlg.getByRole('button', { name: 'Add loan' }).click();
  await expect(dlg).toBeHidden();

  const card = page.getByRole('listitem').filter({ hasText: 'Sample Bank' });
  await expect(card.getByText('****5566')).toBeVisible();
  await expect(card.getByText('Added by you')).toBeVisible();
  await expect(card.getByText(/on day 31/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'EMI reminders' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'EMI due', exact: true })).toBeVisible();
  await noSeriousA11y(page, '/account/loans (list)');
  await noHorizontalOverflow(page);

  await card.getByRole('button', { name: /^Remove/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No loans tracked yet')).toBeVisible();
});

test('staff: advisor workbench queue, call disposition, timeline; fraud signals and groups', async ({ page }) => {
  const phone = randomMobile();
  const name = `Wc Advisor ${tag}`;
  await enquireApi(world.product.slug, { name, phone });
  // same number again under a different name: duplicate + name mismatch signals
  await enquireApi(world.product.slug, { name: `Zed Quimby ${tag}`, phone });

  await staffLogin(page, STAFF);
  await page.goto('/admin/advisor');
  await expect(page.getByRole('heading', { level: 1, name: 'Advisor workbench' })).toBeVisible();
  const row = page.getByRole('row').filter({ hasText: name }).first();
  await expect(row).toBeVisible();
  await expect(row.getByText(/\*{6}\d{4}/)).toBeVisible(); // masked
  await noSeriousA11y(page, '/admin/advisor');

  await row.getByRole('button', { name: /^Work/ }).click();
  const ws = page.getByRole('dialog');
  await expect(ws.getByText(name)).toBeVisible();
  await ws.getByLabel('Call note').fill('Customer asked for a call tomorrow. Otp is 123456');
  await ws.getByLabel('Next action (optional)').fill('Call with options');
  const tomorrow = new Date(Date.now() + 26 * 3_600_000); tomorrow.setMinutes(0);
  const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await ws.getByLabel('Due (needs a next action)').fill(local);
  await ws.getByRole('button', { name: /Call back later/ }).click();
  await expect(page.getByText(/Call logged/)).toBeVisible();
  await expect(ws.getByText('Call: call back later')).toBeVisible();
  await expect(ws.getByText('Call with options').first()).toBeVisible();
  await expect(ws.getByText(/123456/)).toHaveCount(0); // redacted server-side
  await noSeriousA11y(page, '/admin/advisor (workspace)');
  await page.keyboard.press('Escape');

  await page.goto('/admin/fraud');
  await expect(page.getByRole('heading', { level: 1, name: 'Fraud and duplicate review' })).toBeVisible();
  const sig = page.getByRole('row').filter({ hasText: 'Duplicate Phone' }).first();
  await expect(sig).toBeVisible();
  await expect(sig.getByText(/\*{6}\d{4}/)).toBeVisible();
  await noSeriousA11y(page, '/admin/fraud');
  await sig.getByRole('button', { name: /^Review/ }).click();
  await expect(page.getByText(/does not reject the customer/)).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'False positive' }).click();
  await expect(page.getByText('Review saved')).toBeVisible();

  await page.getByRole('button', { name: 'Duplicate groups' }).click();
  const g = page.getByRole('row').filter({ hasText: 'Phone' }).first();
  await expect(g).toBeVisible();
  await g.getByRole('button', { name: /^Compare/ }).click();
  const gd = page.getByRole('dialog', { name: 'Duplicate group' });
  await expect(gd.getByText(name)).toBeVisible();
  await expect(gd.getByRole('button', { name: /Confirm duplicates/ })).toBeDisabled(); // needs a primary
  await noSeriousA11y(page, '/admin/fraud (group)');
});
