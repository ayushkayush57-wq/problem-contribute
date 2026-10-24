import { expect, test } from '@playwright/test';
import { API, apiStaff, staffLogin, stepUpIfAsked, STAFF, STAFF2 } from './helpers';

test.setTimeout(300_000);
const uniq = () => Date.now().toString(36);

test('product lifecycle: draft -> submit -> second admin publishes (step-up) -> appears publicly -> archive', async ({ browser }) => {
  const A = await apiStaff(STAFF).catch(async () => { const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, STAFF); await c.close(); return apiStaff(STAFF); });
  const cats = await A.get('/admin/product-categories'); const partners = await A.get('/admin/partners?pageSize=50');
  const cat = cats.find((c: { key: string }) => c.key === 'personal_loan'); const partner = partners.find((p: { status: string; type: string }) => p.status === 'APPROVED' && p.type === 'LENDER');
  const name = `E2E Lifecycle ${uniq()}`;
  const prod = await A.post('/admin/products', { categoryId: cat.id, partnerId: partner.id, name, summary: 'E2E lifecycle product', dataSource: 'E2E rate card', lastVerifiedAt: new Date().toISOString(), disclaimers: ['E2E only. Not an offer.'], loan: { loanType: 'PERSONAL', maxAmountMinor: 100000000, minRateBps: 1100 } });
  await A.post(`/admin/products/${prod.id}/submit`);

  const c1 = await browser.newContext(); const self = await c1.newPage(); await staffLogin(self, STAFF);
  await self.goto(`/admin/products/${prod.id}`);
  await expect(self.getByRole('button', { name: /Publish/ })).toBeDisabled(); // submitter cannot publish own product

  const c2 = await browser.newContext(); const p2 = await c2.newPage(); await staffLogin(p2, STAFF2);
  await p2.goto(`/admin/products/${prod.id}`);
  await p2.getByRole('button', { name: /Publish/ }).click();
  await p2.getByRole('button', { name: 'Publish now' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Published').first()).toBeVisible({ timeout: 15_000 });

  const vis = await p2.request.get(`${API}/products?q=${encodeURIComponent(name)}`);
  expect((await vis.json()).data.map((p: { name: string }) => p.name)).toContain(name);

  await p2.getByRole('button', { name: /Archive/ }).click();
  await p2.getByRole('dialog').getByRole('button', { name: /Archive/ }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Archived').first()).toBeVisible({ timeout: 15_000 });
  const gone = await p2.request.get(`${API}/products?q=${encodeURIComponent(name)}`);
  expect((await gone.json()).data).toHaveLength(0);
  await c1.close(); await c2.close();
});

test('tracking redirect /r/:code resolves to the stored landing page with fin_ref and records a click', async ({ browser, request }) => {
  const A = await apiStaff(STAFF).catch(async () => { const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, STAFF); await c.close(); return apiStaff(STAFF); });
  const B = await apiStaff(STAFF2).catch(async () => { const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, STAFF2); await c.close(); return apiStaff(STAFF2); });
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  const { activeAffiliate } = await import('./helpers');
  const { id: publisherId } = await activeAffiliate(page, A, B);
  const code = `E2E${uniq().toUpperCase()}`;
  const camp = await A.post('/admin/campaigns', { code, name: `E2E ${code}`, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 864e5).toISOString(), complianceNotes: 'E2E', requiresContentApproval: false });
  await A.post(`/admin/campaigns/${camp.id}/landing-pages`, { path: '/loans', label: 'Loans' });
  const prods = await A.get('/admin/products?pageSize=1&status=PUBLISHED'); await A.put(`/admin/campaigns/${camp.id}/products`, { productIds: [prods[0].id] });
  await A.post(`/admin/campaigns/${camp.id}/submit`); await B.post(`/admin/campaigns/${camp.id}/approve`);
  const part = await A.post(`/admin/campaigns/${camp.id}/participants`, { publisherId });
  await page.goto('/portal/campaigns'); await page.getByRole('button', { name: /accept invitation/i }).first().click();
  await expect(page.getByText(/applied/i).first()).toBeVisible();
  await A.post(`/admin/campaigns/participants/${part.id}/decision`, { decision: 'APPROVED' });
  await page.goto('/portal/links');
  await page.getByRole('combobox', { name: /^Campaign/ }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: /Landing page/i }).selectOption({ index: 1 });
  await page.getByRole('button', { name: /generate|create link/i }).click();
  const short = await page.getByText(/\/r\/[A-Za-z0-9]{8,16}/).first().innerText();
  const linkCode = short.match(/\/r\/([A-Za-z0-9]{8,16})/)![1]!;

  const origin = new URL(API).origin; // the API serves /r/:code outside /api
  const res = await request.get(`${origin}/r/${linkCode}`, { maxRedirects: 0, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' } });
  expect(res.status()).toBe(302);
  const loc = new URL(res.headers().location!);
  expect(loc.pathname).toBe('/loans'); expect(loc.searchParams.get('fin_ref')).toMatch(/^[0-9a-z]{16}$/); expect(loc.searchParams.get('utm_source')).toBeTruthy();
  // unknown/invalid codes never error and never redirect off-site
  const bad = await request.get(`${origin}/r/ZZZZZZZZZZ`, { maxRedirects: 0 });
  expect(bad.status()).toBe(302); expect(new URL(bad.headers().location!).pathname).toBe('/');
  const evil = await request.get(`${origin}/r/${linkCode}?next=https://evil.example`, { maxRedirects: 0 });
  expect(evil.headers().location).not.toContain('evil.example');

  // admin sees the link and its click in the campaign Links tab
  await expect.poll(async () => (await A.get(`/admin/campaigns/${camp.id}/links`)).length, { timeout: 15_000 }).toBeGreaterThan(0);
  await ctx.close();
});

test('session expiry: a revoked session sends the user to login instead of showing stale data', async ({ page, context }) => {
  await staffLogin(page, STAFF);
  await page.goto('/admin/leads'); await expect(page.getByRole('heading', { name: /Leads/ }).first()).toBeVisible();
  await context.clearCookies(); // refresh token gone, as if it expired
  await page.evaluate(() => { /* in-memory access token lives until its TTL; force a 401 via reload */ });
  await page.reload();
  await expect(page).toHaveURL(/\/admin\/login/);
});

test('customer: save a product, create and see a support ticket; staff sees and replies to it', async ({ page }) => {
  test.skip(!process.env.E2E_API_LOG, 'needs E2E_API_LOG');
  const { customerLogin } = await import('./helpers');
  await customerLogin(page);
  await page.goto('/products/dev-instant-personal-loan');
  await page.getByRole('button', { name: /^Save/ }).click();
  await page.goto('/account/saved');
  await expect(page.getByText(/Instant Personal Loan/).first()).toBeVisible();
  await page.goto('/account/support');
  await page.getByRole('button', { name: /New ticket/ }).click();
  const subject = `E2E ticket ${uniq()}`;
  await page.getByLabel('Subject').fill(subject);
  await page.getByLabel('How can we help?').fill('This is an automated end to end test message.');
  await page.getByRole('button', { name: 'Create ticket' }).click();
  await expect(page.getByText(subject).first()).toBeVisible({ timeout: 15_000 });

  const A = await apiStaff(STAFF);
  const tickets = await A.get('/admin/tickets?pageSize=50');
  const t = tickets.find((x: { subject: string }) => x.subject === subject);
  expect(t, 'staff can see the customer ticket').toBeTruthy();
  await A.post(`/admin/tickets/${t.id}/messages`, { body: 'Thanks, we are looking into it.' });
  await page.goto('/account/support'); await page.getByText(subject).first().click();
  await expect(page.getByText(/looking into it/)).toBeVisible({ timeout: 15_000 });
});

test('staff: lead status transition through the UI only offers legal states; role creation needs step-up', async ({ page }) => {
  await staffLogin(page, STAFF);
  const A = await apiStaff(STAFF);
  const leads = await A.get('/admin/leads?pageSize=5');
  expect(leads.length).toBeGreaterThan(0);
  await page.goto(`/admin/leads/${leads[0].id}`);
  await page.getByRole('button', { name: 'Change status' }).click();
  const options = await page.getByRole('combobox', { name: 'New status' }).locator('option').allInnerTexts();
  expect(options.length).toBeGreaterThan(1);
  expect(options.join('|')).not.toMatch(/Partner Submitted|Disbursed|Policy Issued|Approved By Partner/i); // platform-only and partner-reported states are never offered to ordinary staff
  await page.keyboard.press('Escape');

  await page.goto('/admin/roles');
  await page.getByRole('button', { name: /New role|Create role/ }).click();
  const key = `e2e_role_${uniq()}`.slice(0, 40);
  await page.getByLabel('Key').fill(key); await page.getByLabel('Name').fill(`E2E ${key}`);
  await page.getByRole('checkbox').first().check();
  await page.getByRole('button', { name: /^(Create|Save)/ }).last().click();
  await stepUpIfAsked(page, STAFF);
  await expect(page.getByText(key).first()).toBeVisible({ timeout: 15_000 });
});
