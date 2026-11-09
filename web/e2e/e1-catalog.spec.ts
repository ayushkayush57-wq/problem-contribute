import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { apiStaff, staffLogin, stepUpIfAsked, STAFF, STAFF2 } from './helpers';

test.setTimeout(240_000);
const uniq = () => Date.now().toString(36);

async function axeClean(page: Page) {
  // the page fades in (`pub-enter`): measuring contrast mid-animation reads blended colours
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes) e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}

test('E1: admin creates a home loan with fees and a rate slab; a second admin publishes; public pages show fee table, APR and the indicative illustration; compare shows the new rows', async ({ browser }) => {
  const n = uniq();
  const name = `E1 Home Loan ${n}`;
  // setup lookups through the API (assertions below all go through the UI)
  const c1 = await browser.newContext(); const p1 = await c1.newPage();
  await staffLogin(p1, STAFF);
  const A = await apiStaff(STAFF);
  const cats = await A.get('/admin/product-categories');
  const home = cats.find((c: { key: string }) => c.key === 'home_loan');
  expect(home, 'seeded home_loan category').toBeTruthy();
  const partners = await A.get('/admin/partners?pageSize=100');
  const lender = partners.find((p: { displayName: string; status: string }) => p.displayName === '[DEV SAMPLE] Sample Lender' && p.status === 'APPROVED');
  expect(lender, 'seeded sample lender').toBeTruthy();

  // 1. category-driven form
  await p1.goto('/admin/products/new');
  await p1.getByRole('combobox', { name: 'Category' }).selectOption(home.id);
  await p1.getByRole('combobox', { name: 'Partner' }).selectOption(lender.id);
  await p1.getByLabel('Name', { exact: false }).first().fill(name);
  // fields come from the field schema: typed inputs with units, an enum, option checkboxes
  await expect(p1.getByLabel('Loan type code')).toHaveValue('HOME');
  await p1.getByLabel('Minimum loan amount (₹)', { exact: true }).fill('5,00,000');
  await p1.getByLabel('Maximum loan amount (₹)', { exact: true }).fill('50,00,000');
  await p1.getByLabel('Interest rate from (%)', { exact: true }).fill('8.5');
  await p1.getByLabel('Interest rate to (%)', { exact: true }).fill('11');
  await p1.getByLabel('APR (headline) (%)', { exact: true }).fill('8.9');
  await p1.getByLabel('Minimum tenure (months)', { exact: true }).fill('60');
  await p1.getByLabel('Maximum tenure (months)', { exact: true }).fill('240');
  await p1.getByLabel('Rate type').selectOption('FLOATING');
  await p1.getByLabel('Benchmark', { exact: true }).fill('EBLR');
  await p1.getByLabel('Key Fact Statement (KFS) URL').fill('https://lender.example.test/kfs/e1.pdf');
  await p1.getByRole('checkbox', { name: 'Ready to move' }).check(); // required category detail
  await p1.getByLabel('Data source').fill('E1 e2e rate card');
  await p1.getByLabel('Last verified on').fill(new Date().toISOString().slice(0, 10));
  await p1.getByLabel('Disclaimers').fill('E1 e2e sample. Not an offer.');

  // 2. Fees tab
  await p1.getByRole('tab', { name: /^Fees/ }).click();
  await p1.getByRole('button', { name: 'Add fee' }).click();
  await p1.getByLabel(/^Label/).fill('Processing fee');
  await p1.getByLabel('Percent (%)').fill('0.5');
  await p1.getByLabel('Minimum (₹)').fill('10000');
  await p1.getByLabel('Maximum (₹)').fill('50000');

  // 3. Rate slabs tab
  await p1.getByRole('tab', { name: 'Rate slabs' }).click();
  await p1.getByRole('button', { name: 'Add slab' }).click();
  await p1.getByLabel('Effective from').fill('2026-01-01');
  await p1.getByLabel('Rate (% p.a.)').fill('8.5');
  await p1.getByLabel('Min credit score').fill('750');
  await p1.getByLabel('Max credit score').fill('900');
  await p1.getByRole('button', { name: 'Create draft' }).click();
  await expect(p1).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}/, { timeout: 30_000 });
  const id = p1.url().split('/').pop()!;

  // 4. saved as typed data; checklist is green from the server's point of view
  const saved = await A.get(`/admin/products/${id}`);
  expect(saved.loanFees).toHaveLength(1);
  expect(saved.loanFees[0]).toMatchObject({ kind: 'PROCESSING', percentBps: 50, minMinor: '1000000', maxMinor: '5000000' });
  expect(saved.rateSlabs).toHaveLength(1);
  expect(saved.rateSlabs[0]).toMatchObject({ status: 'DRAFT', version: 1, rateBps: 850, minScore: 750 });
  expect(saved.loan).toMatchObject({ minAmountMinor: '50000000', aprBps: 890, rateType: 'FLOATING', categoryDetails: { propertyTypes: ['READY'] } });
  await expect(p1.getByText('The server reports this product ready to publish.')).toBeVisible({ timeout: 20_000 });
  await p1.getByRole('button', { name: 'Submit for review' }).click();
  await expect(p1.getByText('In Review').first()).toBeVisible({ timeout: 20_000 });

  // 5. a different admin publishes (four eyes)
  const c2 = await browser.newContext(); const p2 = await c2.newPage();
  await staffLogin(p2, STAFF2);
  await p2.goto(`/admin/products/${id}`);
  await p2.getByRole('button', { name: 'Publish…' }).click();
  await p2.getByRole('dialog').getByRole('button', { name: /Publish now/ }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Published').first()).toBeVisible({ timeout: 30_000 });
  const slug = (await A.get(`/admin/products/${id}`)).slug as string;

  // 6. public detail page, signed out
  const c3 = await browser.newContext(); const pub = await c3.newPage();
  await pub.goto(`/products/${slug}`);
  await expect(pub.getByRole('heading', { name, level: 1 })).toBeVisible();
  const fees = pub.getByRole('table', { name: 'Fees and charges' });
  await expect(fees).toBeVisible();
  await expect(fees.getByRole('row', { name: /Processing fee/ })).toContainText('0.5% (min ₹10,000, max ₹50,000)');
  await expect(pub.getByText('APR (including fees)')).toBeVisible();
  await expect(pub.getByText('8.9%').first()).toBeVisible();
  const ill = pub.getByTestId('cost-illustration');
  await expect(ill).toBeVisible();
  await expect(ill).toContainText('Indicative');
  await expect(ill).toContainText('Not an offer or a quote');
  await expect(pub.getByRole('table', { name: 'Indicative interest rates by customer profile' })).toContainText('8.5%');
  await expect(pub.getByRole('link', { name: /Key Fact Statement/ })).toHaveAttribute('href', 'https://lender.example.test/kfs/e1.pdf');
  await expect(pub.getByRole('heading', { name: /About \[DEV SAMPLE\] Sample Lender/ })).toBeVisible();
  await expect(pub.getByText('DEV-SAMPLE-RBI-0001')).toBeVisible();
  await expect(pub.getByText('Data may be out of date')).toHaveCount(0); // verified today
  await axeClean(pub);

  // 7. compare with a seeded sample home loan: new rows, "Not supplied" where one product has no value
  await pub.goto(`/compare?slugs=${slug},dev-home-saver-loan`);
  const table = pub.getByRole('table', { name: 'Product comparison' });
  await expect(table).toBeVisible();
  for (const row of ['Processing fee (detail)', 'Prepayment charge', 'Maximum loan-to-value', 'Key Fact Statement published', 'Property types financed']) {
    await expect(table.getByRole('row', { name: new RegExp(row.replace(/[()]/g, '\\$&')) }).first()).toBeVisible();
  }
  await expect(table.getByRole('row', { name: /Processing fee \(detail\)/ })).toContainText('0.50% (min ₹10,000, max ₹50,000) + GST');
  await expect(table.getByRole('row', { name: /Rate by profile/ })).toContainText(/1 rate band.*3 rate bands/);
  await axeClean(pub);
  await c1.close(); await c2.close(); await c3.close();
});

test('E1: insurance detail shows CSR with year and source, riders and exclusions; stale data carries a warning', async ({ page }) => {
  await page.goto('/products/dev-family-health-cover');
  await expect(page.getByRole('heading', { name: /Family Health Cover/, level: 1 })).toBeVisible();
  await expect(page.getByTestId('plan-csr')).toContainText('DEV SAMPLE DATA - not a real CSR');
  await expect(page.getByTestId('plan-csr')).toContainText('FY 2024-25');
  await expect(page.getByRole('table', { name: 'Riders' })).toContainText('Critical illness rider');
  await expect(page.getByRole('heading', { name: 'Exclusions' })).toBeVisible();
  await expect(page.getByText('IRDAI UIN')).toBeVisible();
  await axeClean(page);
});

/** Test-setup only: moves a seeded sample product's verification date (the assertions still go through the UI). */
function setVerifiedDaysAgo(slug: string, days: number | null) {
  const root = resolve(import.meta.dirname, '../..');
  const sql = days === null ? "UPDATE products SET last_verified_at = now() WHERE slug = $1" : "UPDATE products SET last_verified_at = now() - ($2 || ' days')::interval WHERE slug = $1";
  const script = `const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL.split('?')[0]});await c.connect();await c.query(${JSON.stringify(sql)}, ${days === null ? '[process.argv[1]]' : '[process.argv[1], String(process.argv[2])]'});await c.end()})()`;
  execFileSync('node', ['-e', script, slug, String(days ?? '')], { cwd: root, env: process.env, stdio: 'pipe' });
}

test('E1: data verified more than 90 days ago shows the stale-data warning on the page, the card and the compare header', async ({ browser }) => {
  const slug = 'dev-pure-term-plan';
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  try {
    setVerifiedDaysAgo(slug, 120);
    await page.goto(`/products/${slug}`);
    await expect(page.getByTestId('stale-warning')).toContainText('Data may be out of date');
    await expect(page.getByTestId('stale-warning')).toContainText('120 days ago');
    await axeClean(page);
    await page.goto('/category/term_insurance');
    await expect(page.getByText('Check with provider').first()).toBeVisible();
    await page.goto(`/compare?slugs=${slug},dev-term-plan-with-return-of-premium`);
    await expect(page.getByRole('table', { name: 'Product comparison' }).getByText('Check with provider')).toHaveCount(1);
  } finally {
    setVerifiedDaysAgo(slug, null);
    await ctx.close();
  }
  const fresh = await browser.newContext(); const p = await fresh.newPage();
  await p.goto(`/products/${slug}`);
  await expect(p.getByTestId('stale-warning')).toHaveCount(0);
  await fresh.close();
});
