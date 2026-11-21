import AxeBuilder from '@axe-core/playwright';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { API, apiStaff, customerLogin, staffLogin, STAFF } from './helpers';

/**
 * E9 (content/SEO) + E10 (tools) end to end through the real UI against the real backend.
 * API/SQL are used only for setup (glossary seed, city coverage, one published article + Hindi translation).
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(120_000);

const root = resolve(import.meta.dirname, '../..');
const sql = (statement: string) => execFileSync('node', ['-e', `const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL.split('?')[0]});await c.connect();await c.query(process.argv[1]);await c.end()})()`, statement], { cwd: root, env: process.env, stdio: 'pipe' });
const json = async (path: string) => (await (await fetch(`${API}${path}`)).json()).data;
const stamp = Date.now().toString(36);
let lenders: { slug: string; name: string }[] = [];

const noA11yBlockers = async (page: Page, label: string) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
};
const noOverflow = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);

test('setup: seed glossary, city coverage, a published article with a Hindi translation', async ({ page }) => {
  await staffLogin(page);
  const api = await apiStaff(STAFF);
  const seeded = await api.post('/admin/glossary/seed-defaults');
  expect(seeded.total).toBeGreaterThanOrEqual(40);
  const partners = (await api.get('/admin/partners?pageSize=100')) as { id: string; type: string; displayName: string }[];
  for (const p of partners) {
    const r = await fetch(`${API}/admin/lender-profiles/${p.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${api.token}` }, body: JSON.stringify({ cities: ['Pune'], description: `${p.displayName} sample profile for end to end tests.`, customerCarePhone: '1800123456', grievanceOfficerName: 'Test Officer', grievanceOfficerEmail: 'grievance@example.test' }) });
    expect(r.status).toBe(200);
  }
  lenders = await json('/lenders');
  expect(lenders.length).toBeGreaterThanOrEqual(2);

  // One published article, an author, a category (parent) page and a published Hindi translation, inserted directly (the publish workflow is covered by flows-content).
  const uid = (await api.get('/admin/me')).id as string;
  sql(`INSERT INTO authors (id, slug, name, credentials, created_at) VALUES (gen_random_uuid(), 'e9-author-${stamp}', 'E9 Author ${stamp}', 'CFP', now())`);
  sql(`INSERT INTO content_pages (id, public_id, type, slug, title, excerpt, body_markdown, status, published_at, created_by, updated_by, created_at, updated_at, version)
       VALUES (gen_random_uuid(), 'pg_e9cat${stamp}', 'CATEGORY', 'e9-guides-${stamp}', 'E9 Guides ${stamp}', 'Category', 'Category page', 'PUBLISHED', now(), '${uid}', '${uid}', now(), now(), 1)`);
  sql(`INSERT INTO content_pages (id, public_id, type, slug, title, excerpt, body_markdown, status, published_at, author_id, parent_slug, created_by, updated_by, created_at, updated_at, version)
       VALUES (gen_random_uuid(), 'pg_e9art${stamp}', 'ARTICLE', 'e9-article-${stamp}', 'How EMI works ${stamp}', 'A plain explanation.', 'EMI is a **fixed monthly payment**.', 'PUBLISHED', now(), (SELECT id FROM authors WHERE slug='e9-author-${stamp}'), 'e9-guides-${stamp}', '${uid}', '${uid}', now(), now(), 1)`);
  sql(`INSERT INTO content_translations (id, content_page_id, locale, title, excerpt, body_markdown, status, created_at, updated_at)
       VALUES (gen_random_uuid(), (SELECT id FROM content_pages WHERE slug='e9-article-${stamp}'), 'hi', 'ईएमआई कैसे काम करता है ${stamp}', 'सरल व्याख्या।', 'ईएमआई हर महीने की **निश्चित किस्त** है।', 'PUBLISHED', now(), now())`);
});

test('calculators hub groups the tools and links the rate tracker', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/calculators');
  for (const h of ['Loan planning', 'Compare and switch', 'Property', 'Tax and fees', 'Insurance cover']) await expect(page.getByRole('heading', { name: h })).toBeVisible();
  for (const t of ['Part-payment calculator', 'Foreclosure cost calculator', 'Loan comparison', 'Home loan eligibility', 'Home and education loan tax benefit', 'Debt consolidation planner', 'EMI vs rent', 'Step-up and flexi EMI', 'Health cover estimator', 'Human life value (HLV) calculator', 'Motor IDV and NCB estimator', 'Loan fee and GST illustration'])
    await expect(page.getByRole('heading', { name: t })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open the rate tracker' })).toBeVisible();
  await noA11yBlockers(page, 'calc hub');
});

test('part-payment calculator: server result, shareable URL, copy link and print controls', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/calculators/prepayment');
  await expect(page.getByText('Interest saved (before any fee)')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/Calculation version: prepayment-v1/)).toBeVisible();
  await expect(page.getByText(/Illustrative estimate based on the inputs/)).toBeVisible();
  await page.getByLabel('Part-payment amount', { exact: true }).fill('400000');
  await page.getByLabel('Part-payment amount', { exact: true }).blur();
  await expect.poll(() => page.url()).toContain('amount=400000');
  await page.getByRole('button', { name: 'Copy share link' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('amount=400000');
  // The shared link restores the same inputs.
  await page.goto(page.url());
  await expect(page.getByLabel('Part-payment amount', { exact: true })).toHaveValue('400000');
  await expect(page.getByRole('button', { name: 'Print result' })).toBeVisible();
  await page.getByLabel('What should the part-payment do?').selectOption({ label: 'Reduce EMI (keep the tenure)' });
  await expect(page.getByText('New EMI').first()).toBeVisible({ timeout: 15_000 });
  // invalid input sends nothing and says so
  await page.getByLabel('EMIs already paid', { exact: true }).fill('9999');
  await expect(page.getByText(/Maximum is/).first()).toBeVisible();
  await noA11yBlockers(page, 'prepayment');
});

test('loan comparison: optional third loan, table and chart; tax benefit shows the configured year', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/calculators/loan-comparison');
  const table = page.getByRole('table', { name: 'Side by side' });
  await expect(table).toBeVisible({ timeout: 15_000 });
  await expect(table.getByRole('row')).toHaveCount(3); // header + A + B (loan C is optional and off)
  await page.getByRole('group', { name: 'Loan C (optional)' }).getByLabel('Include this').check();
  await expect(table.getByRole('row')).toHaveCount(4, { timeout: 15_000 });
  await expect(page.getByText(/Lowest total cost:/)).toBeVisible();
  await noA11yBlockers(page, 'loan-comparison');
  await page.goto('/calculators/tax-benefit');
  await expect(page.getByText('Estimated yearly tax saving (old regime)')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/old tax regime parameters for FY/)).toBeVisible();
  await noA11yBlockers(page, 'tax-benefit');
});

for (const [slug, headline] of [['foreclosure', /Estimated amount to close/], ['home-loan-eligibility', /Indicative home loan/], ['debt-consolidation', /Estimated (total saving|extra cost)/], ['emi-vs-rent', /better off by/], ['step-up-emi', /Starting EMI|First EMI/], ['health-cover', /Rule-of-thumb total health cover/], ['hlv', /Suggested life cover/], ['motor-idv', /Indicative IDV/], ['gst-fee', /Total upfront fees/]] as const) {
  test(`calculator ${slug} renders a server result without overflow at 320px`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto(`/calculators/${slug}`);
    await expect(page.getByText(headline).first()).toBeVisible({ timeout: 15_000 });
    await noOverflow(page);
    await noA11yBlockers(page, slug);
  });
}

// SKIPPED on purpose: the language switcher was removed from the header at the owner's request, and the home page
// heading this test reads is now the new hero. The translation machinery is unchanged; restore the switcher to re-enable.
test.skip('language switcher: Hindi chrome, persisted, html lang, hreflang; CMS translation overlay', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByTestId('lang-switcher').first().selectOption('hi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('सही ऋण या बीमा');
  await expect(page.getByRole('button', { name: /^ऋण/ }).first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('fin_locale'))).toBe('hi');
  // persists across reload; hreflang alternates are present
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="hi"]')).toHaveCount(1);
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveCount(1);
  // CMS page: Hindi translation overlays, then falls back when switching back
  await page.goto(`/content/e9-article-${stamp}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`ईएमआई कैसे काम करता है ${stamp}`);
  await page.getByTestId('lang-switcher').first().selectOption('en');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`How EMI works ${stamp}`);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goto('/?lang=hi');
  await expect(page.locator('html')).toHaveAttribute('lang', 'hi');
  await page.evaluate(() => localStorage.removeItem('fin_locale'));
});

test('learn hub filters by category and author using CMS facets', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: `How EMI works ${stamp}` })).toBeVisible();
  await page.getByLabel('Category').selectOption({ label: `E9 Guides ${stamp} (1)` });
  await expect(page).toHaveURL(new RegExp(`category=e9-guides-${stamp}`));
  await expect(page.getByRole('heading', { name: `How EMI works ${stamp}` })).toBeVisible();
  await page.getByLabel('Category').selectOption('');
  await page.getByLabel('Author').selectOption({ label: `E9 Author ${stamp}, CFP` });
  await expect(page.getByRole('heading', { name: `How EMI works ${stamp}` })).toBeVisible();
  await noA11yBlockers(page, 'learn');
});

test('lender pages: index, profile with rates/eligibility/contact, truthful structured data', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/lenders');
  await expect(page.getByRole('heading', { name: 'Lenders and insurers' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(lenders[0]!.name.replace(/[[\]()]/g, '\\$&')) })).toBeVisible();
  await noA11yBlockers(page, 'lenders');
  const l = lenders.find((x) => x.slug) ?? lenders[0]!;
  await page.goto(`/lenders/${l.slug}`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(l.name);
  for (const h of ['Rates', 'Products', 'Eligibility summary', 'Customer care', 'Grievance officer']) await expect(page.getByRole('heading', { name: h })).toBeVisible();
  await expect(page.getByText(/Data last verified on/)).toBeVisible();
  await expect(page.getByRole('link', { name: '1800123456' })).toBeVisible();
  await expect(page.getByText('Test Officer')).toBeVisible();
  const ld = (await page.locator('script[type="application/ld+json"]').allTextContents()).join('\n');
  expect(ld).toContain('"BreadcrumbList"');
  expect(ld).toContain('"Organization"');
  expect(ld).not.toMatch(/aggregateRating|ratingValue|"review"/);
  await noA11yBlockers(page, 'lender detail');
  await page.setViewportSize({ width: 320, height: 700 });
  await noOverflow(page);
  await page.goto('/lenders/no-such-lender');
  await expect(page.getByText('We could not find that lender')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('city page: indexable when >= 2 products serve the city, 404 state otherwise; lender comparison page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  const cities = (await json('/cities')) as { category: { key: string }; slug: string; indexable: boolean }[];
  const idx = cities.find((c) => c.slug === 'pune' && c.indexable);
  expect(idx, 'Pune should be indexable for at least one category').toBeTruthy();
  await page.goto(`/loans/${idx!.category.key}/in/pune`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('in Pune');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /^index/);
  await expect(page.getByRole('heading', { name: /Products serving Pune/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toBeVisible();
  await noA11yBlockers(page, 'city');
  await page.goto(`/loans/${idx!.category.key}/in/atlantis`);
  await expect(page.getByText('We could not find that page')).toBeVisible();

  // lender-vs-lender: find a pair that shares a category
  const [a, b] = lenders;
  const pair = `${a!.slug}-vs-${b!.slug}`;
  const res = await fetch(`${API}/lender-comparisons/${pair}`);
  if (res.status === 200) {
    const cat = (await res.json()).data.category.key as string;
    await page.goto(`/compare/${pair}?category=${cat}`);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(' vs ');
    await expect(page.getByRole('table').first()).toBeVisible();
    await expect(page.getByText(/not a ranking|Not a ranking|not a recommendation/i).first()).toBeVisible();
    await noA11yBlockers(page, 'compare pair');
  }
  await page.goto('/compare/ghost-vs-phantom');
  await expect(page.getByText('We could not find that comparison')).toBeVisible();
});

test('glossary: 40+ terms, search, term page with definition, Hindi falls back to English', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/glossary');
  await expect(page.getByRole('heading', { name: 'Finance glossary' })).toBeVisible();
  await expect.poll(async () => page.locator('dt').count(), { timeout: 15_000 }).toBeGreaterThanOrEqual(40);
  await page.getByLabel('Search terms').fill('foreclosure');
  await expect(page.getByRole('link', { name: 'Foreclosure' })).toBeVisible();
  await expect(page.locator('dt')).toHaveCount(1, { timeout: 10_000 });
  await noA11yBlockers(page, 'glossary');
  await page.goto('/glossary/emi');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('EMI');
  await expect(page.getByText(/fixed amount you pay your lender every month/)).toBeVisible();
  const ld = (await page.locator('script[type="application/ld+json"]').allTextContents()).join('\n');
  expect(ld).toContain('DefinedTerm');
  await noA11yBlockers(page, 'glossary term');
  await page.goto('/glossary/emi?lang=hi');
  await expect(page.getByText('not yet available in your language')).toBeVisible();
  await page.goto('/glossary/does-not-exist');
  await expect(page.getByText('We could not find that term')).toBeVisible();
});

test('rate tracker: per-lender table with updated-on, history, and a customer price alert lifecycle', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('fin_cookie_choice', 'rejected'));
  await page.goto('/rates');
  await expect(page.getByRole('heading', { name: 'Interest rate tracker' })).toBeVisible();
  await page.getByRole('link', { name: /Personal Loan rates/i }).first().click();
  await expect(page.getByRole('heading', { name: /interest rates/ })).toBeVisible();
  await expect(page.getByText(/Rates last updated on/)).toBeVisible();
  const table = page.getByRole('table', { name: /Advertised rate range by lender/ });
  await expect(table).toBeVisible();
  await expect(table.getByRole('row').nth(1)).toContainText(/%/);
  await expect(page.getByText(/not a recommendation/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Log in' })).toBeVisible(); // alerts need a customer session
  await noA11yBlockers(page, 'rates');
  await page.setViewportSize({ width: 320, height: 700 });
  await noOverflow(page);
  await page.setViewportSize({ width: 1280, height: 800 });

  await customerLogin(page);
  await page.goto('/rates/personal_loan');
  await page.getByRole('button', { name: 'Create alert' }).click();
  await expect(page.getByRole('list', { name: 'Your alerts' })).toContainText('drop of 0.25 points');
  await page.getByRole('button', { name: /Delete alert for/ }).click();
  await expect(page.getByRole('list', { name: 'Your alerts' })).toHaveCount(0);
});

test('sitemap lists the new page families', async () => {
  const xml = await (await fetch(`${API.replace('/api/v1', '')}/sitemap.xml`)).text();
  for (const frag of ['/lenders</loc>', `/lenders/${lenders[0]!.slug}`, '/glossary/emi', '/calculators/prepayment', '/rates/personal_loan', '/loans/personal_loan/in/pune']) expect(xml).toContain(frag);
  const robots = await (await fetch(`${API.replace('/api/v1', '')}/robots.txt`)).text();
  expect(robots).toContain('Sitemap:');
});

test('admin: glossary CRUD, Hindi translation, lender page editor and rate tracker view', async ({ page }) => {
  await staffLogin(page);
  // glossary
  await page.goto('/admin/glossary');
  await expect(page.getByRole('heading', { name: 'Glossary' })).toBeVisible();
  await page.getByRole('button', { name: 'New term' }).click();
  const dlg = page.getByRole('dialog');
  await dlg.getByLabel(/^Slug/).fill(`e9-term-${stamp}`);
  await dlg.getByLabel(/^Term/).fill(`E9 Term ${stamp}`);
  await dlg.getByLabel(/^Definition/).fill('A definition written for the end to end test.');
  await dlg.getByLabel('Status').selectOption('PUBLISHED');
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`E9 Term ${stamp}`)).toBeVisible({ timeout: 15_000 });
  expect((await json(`/glossary/e9-term-${stamp}`)).term).toBe(`E9 Term ${stamp}`);
  await page.getByRole('row').filter({ hasText: `E9 Term ${stamp}` }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText(`E9 Term ${stamp}`)).toHaveCount(0, { timeout: 15_000 });
  await noA11yBlockers(page, 'admin glossary');

  // translations
  await page.goto('/admin/translations');
  await page.getByLabel('Search').fill(`How EMI works ${stamp}`);
  await page.getByRole('row').filter({ hasText: `How EMI works ${stamp}` }).getByRole('button', { name: 'Hindi' }).click();
  const t = page.getByRole('dialog');
  await expect(t.getByLabel(/Title \(Hindi\)/)).toHaveValue(`ईएमआई कैसे काम करता है ${stamp}`);
  await t.getByLabel(/Summary \(Hindi\)/).fill('अद्यतन सरल व्याख्या।');
  await t.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Translation saved')).toBeVisible();
  const hi = await json(`/content/e9-article-${stamp}?locale=hi`);
  expect(hi.excerpt).toBe('अद्यतन सरल व्याख्या।');

  // lender page editor
  await page.goto('/admin/lender-pages');
  await page.getByRole('row').filter({ hasText: lenders[0]!.name.replace('[DEV SAMPLE] ', '') }).first().getByRole('button', { name: 'Edit profile' }).click();
  const e = page.getByRole('dialog');
  await e.getByLabel('Description').fill('Edited through the admin lender page editor.');
  await e.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();
  expect((await json(`/lenders/${lenders[0]!.slug}`)).description).toBe('Edited through the admin lender page editor.');

  // rate tracker view
  await page.goto('/admin/rate-tracker');
  await expect(page.getByRole('heading', { name: 'Rate tracker' })).toBeVisible();
  await expect(page.getByRole('table', { name: 'Advertised ranges by lender' })).toBeVisible({ timeout: 15_000 });
  await noA11yBlockers(page, 'admin rates');
});
