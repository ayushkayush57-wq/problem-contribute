import { expect, test } from '@playwright/test';
import { staffLogin, stepUpIfAsked, STAFF, STAFF2 } from './helpers';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test.setTimeout(120_000);
const uniq = () => Date.now().toString(36);

test('5. admin creates a loan product draft via the real form', async ({ page }) => {
  await staffLogin(page);
  await page.goto('/admin/products/new');
  await page.getByRole('combobox', { name: 'Category' }).selectOption({ label: 'Personal Loan (LOAN)' });
  await page.getByRole('combobox', { name: 'Partner' }).selectOption({ label: '[DEV SAMPLE] Sample Lender (LENDER, APPROVED)' });
  const name = `E2E Product ${uniq()}`;
  await page.getByLabel('Name', { exact: false }).first().fill(name);
  await page.getByLabel('Data source').fill('E2E rate card');
  await page.getByLabel('Last verified on').fill(new Date().toISOString().slice(0, 10));
  await page.getByLabel('Disclaimers').fill('E2E sample. Not an offer.');
  await page.getByLabel(/Loan type/i).fill('PERSONAL');
  await page.getByRole('button', { name: 'Create draft' }).click();
  await expect(page).toHaveURL(/\/admin\/products\/[0-9a-f-]{36}/);
  await expect(page.getByText(name).first()).toBeVisible();
  await page.goto('/admin/products?q=' + encodeURIComponent(name));
  await expect(page.getByRole('row', { name: new RegExp(name) })).toBeVisible();
});

test('6. admin uploads a partner CSV; uploader cannot commit, second admin can', async ({ browser }) => {
  const name = `E2E Partner ${uniq()}`;
  const csv = ['legalName,displayName,type,contactEmail,contactPhone,coverage,internalNotes', `${name} Pvt Ltd,${name},LENDER,ops@example.test,+911234567890,IN,`, `${name} Pvt Ltd,${name},LENDER,ops@example.test,+911234567890,IN,`, ',,BAD,,,,'].join('\n');
  const file = join(tmpdir(), `partners-${uniq()}.csv`); writeFileSync(file, csv);

  const ctx1 = await browser.newContext(); const p1 = await ctx1.newPage();
  await staffLogin(p1, STAFF);
  await p1.goto('/admin/imports');
  await p1.locator('input[type=file]').setInputFiles(file);
  await p1.getByRole('button', { name: 'Upload and validate' }).click();
  // validation is asynchronous server-side; the UI polls and shows counts incl. invalid + duplicate rows
  // The history table also shows "Preview Ready" for earlier runs, so wait on THIS job's counters (first <dd> is Total): 3 rows = 1 valid, 1 duplicate, 1 invalid.
  await expect(p1.getByRole('definition').first()).toHaveText('3', { timeout: 30_000 });
  await p1.getByRole('combobox', { name: 'Row status' }).selectOption('DUPLICATE');
  await expect(p1.getByRole('row', { name: /Duplicate/ })).toBeVisible();
  const importUrl = p1.url();

  // four-eyes: the uploader is refused by the API even when the UI lets them try
  await p1.getByRole('checkbox', { name: /Skip invalid rows/ }).check();
  await p1.getByRole('button', { name: /Commit import/ }).click();
  await p1.getByRole('dialog').getByRole('button', { name: /^Commit/ }).click();
  await stepUpIfAsked(p1, STAFF);
  await expect(p1.getByText(/cannot commit|own import|uploader|different/i).first()).toBeVisible({ timeout: 15_000 });

  const ctx2 = await browser.newContext(); const p2 = await ctx2.newPage();
  await staffLogin(p2, STAFF2);
  await p2.goto('/admin/imports');
  await p2.getByRole('button', { name: new RegExp(file.split('/').pop()!) }).first().click();
  await p2.getByRole('checkbox', { name: /Skip invalid rows/ }).check();
  await p2.getByRole('button', { name: /Commit import/ }).click();
  await p2.getByRole('dialog').getByRole('button', { name: /^Commit/ }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText('Completed').first()).toBeVisible({ timeout: 45_000 });
  void importUrl;
  await ctx1.close(); await ctx2.close();
});

test('7b. insurance products CSV: template -> upload -> validation report (valid, invalid, duplicate) -> second admin commits -> DRAFT products exist', async ({ browser }) => {
  test.setTimeout(240_000);
  const { API: base, apiStaff } = await import('./helpers');
  const A = await apiStaff(STAFF).catch(async () => { const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, STAFF); await c.close(); return apiStaff(STAFF); });
  const partners = await A.get('/admin/partners?pageSize=50');
  const insurer = partners.find((p: { type: string; status: string; publicId: string }) => p.type === 'INSURER' && p.status === 'APPROVED');
  expect(insurer, 'seeded approved insurer').toBeTruthy();
  const tpl = await (await fetch(`${base}/admin/imports/templates/INSURANCE_PRODUCTS`, { headers: { authorization: `Bearer ${A.token}` } })).text();
  const header = tpl.split('\n')[0]!.split(',');
  const cell = (x: string) => (/[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x);
  const row = (v: Record<string, string>) => header.map((h) => cell(v[h] ?? '')).join(',');
  const n = uniq();
  const ok = { categoryKey: 'health_insurance', partnerPublicId: insurer.publicId, name: `E2E Health ${n}`, policyType: 'HEALTH', dataSource: 'E2E sheet', lastVerifiedAt: new Date().toISOString().slice(0, 10), minCoverMinor: '50000000', maxCoverMinor: '500000000', exclusions: 'Pre-existing;Cosmetic' };
  const csv = [header.join(','), row(ok), row(ok), row({ ...ok, name: `E2E Bad ${n}`, minCoverMinor: '900', maxCoverMinor: '100' }), row({ ...ok, name: `=HYPERLINK("x")${n}` })].join('\n');
  const { writeFileSync } = await import('node:fs'); const { join } = await import('node:path'); const { tmpdir } = await import('node:os');
  const file = join(tmpdir(), `insurance-${n}.csv`); writeFileSync(file, csv);

  const c1 = await browser.newContext(); const p1 = await c1.newPage(); await staffLogin(p1, STAFF);
  await p1.goto('/admin/imports');
  await p1.locator('label', { hasText: 'Insurance products' }).click();
  await p1.locator('input[type=file]').setInputFiles(file);
  await p1.getByRole('button', { name: 'Upload and validate' }).click();
  await expect(p1.getByRole('definition').first()).toHaveText('4', { timeout: 40_000 });
  await p1.getByRole('combobox', { name: 'Row status' }).selectOption('INVALID');
  await expect(p1.getByRole('row', { name: /Invalid/ }).first()).toBeVisible();
  await p1.getByRole('combobox', { name: 'Row status' }).selectOption('DUPLICATE');
  await expect(p1.getByRole('row', { name: /Duplicate/ })).toBeVisible();

  const c2 = await browser.newContext(); const p2 = await c2.newPage(); await staffLogin(p2, STAFF2);
  await p2.goto('/admin/imports');
  await p2.getByRole('button', { name: new RegExp(file.split('/').pop()!) }).first().click();
  await p2.getByRole('checkbox', { name: /Skip invalid rows/ }).check();
  await p2.getByRole('button', { name: /Commit import/ }).click();
  await p2.getByRole('dialog').getByRole('button', { name: /^Commit/ }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(p2.getByText(/Server confirmed: import completed/i)).toBeVisible({ timeout: 60_000 });
  const created = await A.get(`/admin/products?q=${encodeURIComponent(`E2E Health ${n}`)}`);
  expect(created).toHaveLength(1); expect(created[0].status).toBe('DRAFT');
  await c1.close(); await c2.close();
});
