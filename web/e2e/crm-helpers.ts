import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, type Browser, type Page } from '@playwright/test';
import { API, apiStaff, lastOtp, staffLogin, STAFF } from './helpers';

export type Api = Awaited<ReturnType<typeof apiStaff>>;
export const uniq = () => `${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
export const WEBHOOK_SECRET = 'e2e-partner-webhook-secret-0123456789abcdef';

/** A real staff API session; enrols TOTP through the real login UI the first time a user is seen. */
export async function staffApi(browser: Browser, u = STAFF): Promise<Api> {
  try { return await apiStaff(u); } catch {
    const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, u); await c.close();
    return apiStaff(u);
  }
}

/** Retries once after an explicit step-up when the API demands it. */
export async function withStepUp<T>(api: Api, fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (e) {
    if (!/STEP_UP_REQUIRED/.test(String(e))) throw e;
    await api.stepUp(); return fn();
  }
}

/** Partner webhook as a partner sends it: HMAC-SHA256 over `${t}.${rawBody}` in `X-Signature: t=..,v1=..`. */
export function signPartnerEvent(secret: string, body: object, tOffset = 0) {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000) + tOffset;
  return { raw, header: `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` };
}
export async function sendPartnerEvent(partnerPublicId: string, secret: string, body: object) {
  const { raw, header } = signPartnerEvent(secret, body);
  const r = await fetch(`${API}/webhooks/partners/${partnerPublicId}/events`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': header }, body: raw });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
}

/** Smallest well-formed PDF; the server sniffs magic bytes, not the name. */
export const tinyPdf = () => Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

/** Public enquiry exactly as a visitor does it. Returns the lead reference. */
export async function enquireViaUi(page: Page, o: { slug: string; name: string; phone: string; email?: string; city?: string; shareWithPartners: boolean }) {
  await page.goto(`/enquire/${o.slug}`);
  await page.getByLabel('Full name').fill(o.name);
  await page.getByLabel('Mobile number').fill(o.phone);
  if (o.email) await page.getByLabel(/^Email/).fill(o.email);
  if (o.city) await page.getByLabel(/^City/).fill(o.city);
  await page.getByLabel(/^Amount needed/).fill('250000');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('I have read and agree to the above').check();
  if (o.shareWithPartners) await page.getByLabel(/Partner Sharing/i).check();
  await page.getByRole('button', { name: 'Submit enquiry' }).click();
  await expect(page.getByRole('heading', { name: 'Enquiry received' })).toBeVisible({ timeout: 15_000 });
  const ref = (await page.locator('p.font-mono').first().innerText()).trim();
  expect(ref).toMatch(/^lead_/);
  return ref;
}

/** Same as the public form but through the API (set-up only). */
export async function enquireApi(slug: string, o: { name: string; phone: string; share?: boolean }) {
  const consent = async (p: string) => (await (await fetch(`${API}/consent/${p}/current`)).json()).data as { purpose: string; version: number };
  const [l, s, m] = await Promise.all([consent('LEAD_SUBMISSION'), consent('PARTNER_SHARING'), consent('MARKETING_COMMS')]);
  const r = await fetch(`${API}/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    productSlug: slug, name: o.name, phone: o.phone, city: 'Pune', requestedAmountMinor: 25_000_000,
    consents: [{ purpose: l.purpose, version: l.version, granted: true }, { purpose: s.purpose, version: s.version, granted: o.share !== false }, { purpose: m.purpose, version: m.version, granted: false }],
  }) });
  if (r.status !== 202) throw new Error(`enquiry -> ${r.status} ${await r.text()}`);
  return (await r.json()).data.reference as string;
}

export async function leadByRef(A: Api, ref: string) {
  let found: { id: string }[] = [];
  await expect.poll(async () => { found = await A.get(`/admin/leads?q=${ref}`); return found.length; }, { timeout: 15_000 }).toBe(1);
  return found[0]!.id;
}
export const leadDetail = (A: Api, id: string) => A.get(`/admin/leads/${id}`);

export async function advanceLead(A: Api, leadId: string, path: string[]) {
  for (const to of path) await A.post(`/admin/leads/${leadId}/status`, { to });
}

export interface World {
  partner: { id: string; publicId: string; displayName: string };
  product: { id: string; slug: string; name: string };
}

/**
 * Approved lender + contract + active SIMULATOR lead-submission integration (shared webhook secret) + one published,
 * partner-approved product. Goes through the real maker-checker API (set-up only; UI specs assert behaviour).
 */
export async function buildWorld(A: Api, B: Api, tag: string): Promise<World> {
  const settings = await A.get('/admin/settings') as { key: string; value: unknown }[];
  if (settings.find((s) => s.key === 'compliance.regulated_lending_referrals_enabled')?.value !== true) {
    const r = await withStepUp(A, () => A.put('/admin/settings/compliance.regulated_lending_referrals_enabled', { value: true })) as { applied: boolean; approvalId?: string };
    if (!r.applied && r.approvalId) await withStepUp(B, () => B.post(`/admin/approvals/${r.approvalId}/approve`));
  }
  const partner = await A.post('/admin/partners', { legalName: `E2E Lender ${tag} Pvt Ltd`, displayName: `E2E Lender ${tag}`, type: 'LENDER', contactEmail: `ops-${tag}@lender.test`, coverage: ['IN'] });
  await A.post(`/admin/partners/${partner.id}/contracts`, { reference: `C-${tag}`, effectiveFrom: new Date(Date.now() - 864e5).toISOString() });
  await A.post(`/admin/partners/${partner.id}/submit-review`);
  await withStepUp(B, () => B.post(`/admin/partners/${partner.id}/approve`));
  await withStepUp(A, () => A.put(`/admin/partners/${partner.id}/integrations/LEAD_SUBMISSION`, { adapter: 'simulator', mode: 'SIMULATOR', config: { simulate: 'ok', fields: ['name', 'phone', 'city'] }, webhookSecret: WEBHOOK_SECRET }));
  await withStepUp(A, () => A.post(`/admin/partners/${partner.id}/integrations/LEAD_SUBMISSION/activate`));
  const product = await makeProduct(A, partner.id, `E2E CRM Loan ${tag}`);
  await A.post(`/admin/products/${product.id}/submit`);
  await withStepUp(B, () => B.post(`/admin/products/${product.id}/publish`));
  await withStepUp(B, () => B.put(`/admin/partners/${partner.id}/products/${product.id}`, { approved: true }));
  return { partner: { id: partner.id, publicId: partner.publicId, displayName: partner.displayName }, product: { id: product.id, slug: product.slug, name: product.name } };
}

export async function makeProduct(A: Api, partnerId: string, name: string) {
  const cats = await A.get('/admin/product-categories');
  const cat = cats.find((c: { key: string }) => c.key === 'personal_loan');
  return A.post('/admin/products', { categoryId: cat.id, partnerId, name, summary: 'E2E CRM product', dataSource: 'E2E rate card', lastVerifiedAt: new Date().toISOString(), disclaimers: ['E2E only. Not an offer.'], documentsRequired: ['pan', 'salary_slip'], loan: { loanType: 'PERSONAL', maxAmountMinor: 100000000, minRateBps: 1100 } });
}

export const staffId = async (A: Api, email: string) => ((await A.get('/admin/users?pageSize=100')) as { id: string; email: string }[]).find((u) => u.email === email)!.id;

/** Latest simulator email link for `email`, read from the API debug log. */
export function lastEmailLink(email: string, pathHint: RegExp): string {
  const log = process.env.E2E_API_LOG; if (!log) throw new Error('Set E2E_API_LOG');
  const text = readFileSync(log, 'utf8');
  const at = text.lastIndexOf(`Email to ${email} (simulator)`);
  if (at < 0) throw new Error('email not found in API log');
  const m = text.slice(at).match(new RegExp(`https?://[^\\s\\\\]+${pathHint.source}[A-Za-z0-9_-]+`));
  if (!m) throw new Error('no link in email');
  return m[0];
}

/** Customer OTP login for a fixed mobile. */
export async function customerLoginAs(page: Page, mobile: string) {
  await page.goto('/login');
  await page.getByLabel('Mobile number').fill(mobile);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor();
  let code = '';
  await expect.poll(() => { try { code = lastOtp(mobile.slice(-4)); return code; } catch { return ''; } }, { timeout: 10_000 }).toMatch(/^\d{6}$/);
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
}

/** The customer's bearer token, captured from the SPA's own traffic (authorization probes only). */
export function captureBearer(page: Page): () => string {
  let token = '';
  page.on('request', (r) => { const a = r.headers()['authorization']; if (a && r.url().includes('/api/v1/me')) token = a.replace(/^Bearer /, ''); });
  return () => token;
}
