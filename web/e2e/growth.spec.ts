import { expect, test, type Page } from '@playwright/test';
import { API, apiStaff, newAffiliate, staffLogin, stepUpIfAsked, STAFF, STAFF2 } from './helpers';

test.setTimeout(300_000);

const confirmIfDialog = async (page: Page, name: RegExp) => { const b = page.getByRole('dialog').getByRole('button', { name }); if (await b.waitFor({ timeout: 3000 }).then(() => true, () => false)) await b.click(); };

test('7-9. staff approves an affiliate; affiliate creates a permitted link; staff reviews campaign + finance', async ({ browser }) => {
  const aff = newAffiliate();
  expect((await fetch(`${API}/portal/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(aff) })).status).toBe(201);

  const c1 = await browser.newContext(); const p1 = await c1.newPage(); await staffLogin(p1, STAFF);
  const c2 = await browser.newContext(); const p2 = await c2.newPage(); await staffLogin(p2, STAFF2);

  // 7. reviewer (A) records verification + starts review; approver (B) approves + activates (separation of duties)
  await p1.goto(`/admin/publishers?q=${encodeURIComponent(aff.displayName)}`);
  await p1.getByText(aff.displayName).first().click();
  await expect(p1.getByRole('heading', { level: 1 })).toContainText(aff.displayName);
  const publisherUrl = p1.url(); const publisherId = publisherUrl.split('/').pop()!;
  await p1.getByRole('tab', { name: 'Verifications' }).click();
  await p1.getByLabel('Kind').selectOption('IDENTITY');
  await p1.getByLabel('Status').selectOption('VERIFIED');
  const saved = p1.waitForResponse((r) => r.url().includes('/verifications') && r.request().method() === 'POST');
  await p1.getByRole('button', { name: 'Save verification' }).click();
  expect((await saved).status()).toBe(201);
  await p1.getByRole('tab', { name: 'Profile', exact: true }).click();
  await p1.getByRole('button', { name: 'Start review' }).click(); await confirmIfDialog(p1, /^Start review/);
  await expect(p1.getByText('Under Review').first()).toBeVisible();
  // the reviewer cannot also approve (server rule surfaced in the UI)
  await p1.getByRole('button', { name: /^Approve/ }).click(); await confirmIfDialog(p1, /^Approve/); await stepUpIfAsked(p1, STAFF);
  await expect(p1.getByText(/Separation of duties/i).first()).toBeVisible({ timeout: 15_000 });

  await p2.goto(publisherUrl);
  await p2.getByRole('button', { name: /^Approve/ }).click(); await confirmIfDialog(p2, /^Approve/); await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Approved').first()).toBeVisible({ timeout: 15_000 });
  await p2.getByRole('button', { name: /^Activate/ }).click(); await confirmIfDialog(p2, /^Activate/); await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Active').first()).toBeVisible({ timeout: 15_000 });

  // campaign setup through the API (A creates + submits, B approves)
  const A = await apiStaff(STAFF); const B = await apiStaff(STAFF2);
  const products = await A.get('/admin/products?pageSize=1&status=PUBLISHED');
  const code = `E2E${Date.now().toString(36).toUpperCase()}`;
  const camp = await A.post('/admin/campaigns', { code, name: `E2E Campaign ${code}`, startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 30 * 864e5).toISOString(), complianceNotes: 'E2E: disclosures required.', requiresContentApproval: false });
  await A.post(`/admin/campaigns/${camp.id}/landing-pages`, { path: '/loans', label: 'Loans' });
  await A.put(`/admin/campaigns/${camp.id}/products`, { productIds: [products[0].id] });
  await A.post(`/admin/campaigns/${camp.id}/submit`);
  await B.post(`/admin/campaigns/${camp.id}/approve`);
  const part = await A.post(`/admin/campaigns/${camp.id}/participants`, { publisherId });

  // 8. the affiliate accepts the invitation in the portal; staff approves the participation; the affiliate creates a link
  const c3 = await browser.newContext(); const pa = await c3.newPage();
  await pa.goto('/portal/login');
  await pa.getByLabel('Email').fill(aff.email); await pa.getByLabel('Password').fill(aff.password);
  await pa.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(pa).toHaveURL(/\/portal\/dashboard/);
  await pa.goto('/portal/campaigns');
  const card = pa.getByText(code).first(); await expect(card).toBeVisible();
  await pa.getByRole('button', { name: /accept invitation/i }).first().click();
  await expect(pa.getByText(/applied/i).first()).toBeVisible();
  await A.post(`/admin/campaigns/participants/${part.id}/decision`, { decision: 'APPROVED' });

  await pa.goto('/portal/links');
  await pa.getByRole('combobox', { name: /^Campaign/ }).selectOption({ index: 1 });
  await pa.getByRole('combobox', { name: /Landing page/i }).selectOption({ index: 1 });
  await pa.getByRole('button', { name: /generate|create link/i }).click();
  await expect(pa.getByText(/\/r\/[A-Za-z0-9]{8,16}/).first()).toBeVisible({ timeout: 15_000 });

  // 9. staff reviews the campaign and the finance dashboards load with real data
  await p2.goto(`/admin/campaigns/${camp.id}`);
  await expect(p2.getByRole('heading', { level: 1 })).toContainText(code);
  await p2.goto('/admin/finance');
  await expect(p2.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(p2.getByText(/payable/i).first()).toBeVisible();
  await c1.close(); await c2.close(); await c3.close();
});
