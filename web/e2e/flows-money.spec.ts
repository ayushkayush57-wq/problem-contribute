import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { API, activeAffiliate, staffLogin, stepUpIfAsked, STAFF, STAFF2, STAFF3 } from './helpers';
import { formatPaise } from '../src/lib/formatting';
import { PARTNER_SECRET, api, confirmDialog, formatLocal, partnerEvent, paymentEvent, sql, toast } from './money-helpers';

test.setTimeout(600_000);
test.use({ actionTimeout: 20_000, navigationTimeout: 30_000 });
test.describe.configure({ mode: 'serial' });
const uniq = () => Date.now().toString(36).toUpperCase();

let ctxs: BrowserContext[] = [];
let A: Page; let B: Page; let C: Page; // three distinct super_admins logged in through the real UI
test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000); // three UI logins, each may wait for a fresh 30 s TOTP window
  for (const [i, u] of [STAFF, STAFF2, STAFF3].entries()) {
    const ctx = await browser.newContext(); ctxs.push(ctx);
    const p = await ctx.newPage(); await staffLogin(p, u);
    if (i === 0) A = p; else if (i === 1) B = p; else C = p;
  }
});
test.afterAll(async () => { for (const c of ctxs) await c.close(); });

const tab = (p: Page, name: string | RegExp) => p.getByRole('tab', { name }).click();
const badge = (p: Page, text: string) => expect(p.getByText(text, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
let campaignId = ''; let code = '';

test('1. campaign lifecycle: create, edit, assets, products, submit, send-back, resubmit, approve (SoD + step-up), pause/resume', async () => {
  test.skip(!!process.env.SKIP_EARLY, 'iteration shortcut');
  code = `FM${uniq()}`;
  await A.goto('/admin/campaigns/new');
  await A.getByLabel('Code').fill(code);
  await A.getByLabel(/^Name/).fill(`Money flow ${code}`);
  await A.getByLabel('Starts at').fill(formatLocal(new Date(Date.now() - 3600_000)));
  await A.getByLabel('Ends at').fill(formatLocal(new Date(Date.now() + 30 * 864e5)));
  await A.getByLabel('Publishers need approved content').check();
  await A.getByRole('button', { name: 'Create draft' }).click();
  await toast(A, 'Campaign created as draft');
  await expect(A).toHaveURL(/\/admin\/campaigns\/[0-9a-f-]{36}$/);
  campaignId = A.url().split('/').pop()!;
  await badge(A, 'Draft');
  // submit is refused client-side/server-side while incomplete: the readiness notice lists what is missing
  await expect(A.getByText('Submit prerequisites missing')).toBeVisible();

  // edit while DRAFT
  await A.getByRole('link', { name: 'Edit' }).click();
  await A.getByLabel(/^Name/).fill(`Money flow edited ${code}`);
  await A.getByLabel('Compliance notes').fill('E2E: all promotions carry the required disclosures.');
  await A.getByLabel('Promo terms').fill('E2E promo terms');
  await A.getByRole('button', { name: 'Save changes' }).click();
  await toast(A, 'Campaign saved');
  await expect(A.getByRole('heading', { level: 1 })).toContainText(`Money flow edited ${code}`);
  const srv = await (await api(STAFF)).get(`/admin/campaigns/${campaignId}`);
  expect(srv.name).toBe(`Money flow edited ${code}`); expect(srv.complianceNotes).toContain('disclosures'); expect(srv.status).toBe('DRAFT');

  // landing page + creative
  await tab(A, /Landing pages/);
  await A.getByLabel('Path').fill('/personal-loan'); await A.getByLabel('Label').fill('Personal loans');
  await A.getByRole('button', { name: 'Add landing page' }).click(); await toast(A, 'Landing page added');
  await expect(A.getByText('Personal loans')).toBeVisible();
  await A.getByLabel('Title').fill('E2E banner'); await A.getByLabel('Reference (URL or text)').fill('https://example.test/banner.png');
  await A.getByLabel('Approved (visible to publishers)').check();
  await A.getByRole('button', { name: 'Add creative' }).click(); await toast(A, 'Creative added');
  await expect(A.getByText(/E2E banner.*Visible to publishers/)).toBeVisible();

  // products
  await tab(A, /Products/);
  await A.getByRole('checkbox').first().check();
  await A.getByRole('button', { name: 'Save product selection' }).click(); await toast(A, 'Products saved');
  expect((await (await api(STAFF)).get(`/admin/campaigns/${campaignId}`)).products).toHaveLength(1);

  // submit
  await A.getByRole('button', { name: 'Submit for approval' }).click();
  await confirmDialog(A, 'Submit for approval');
  await badge(A, 'Pending Approval');

  // B sends back (reason), A resubmits
  await B.goto(`/admin/campaigns/${campaignId}`);
  await B.getByRole('button', { name: 'Send back to draft' }).click();
  await confirmDialog(B, 'Send back to draft', { reason: 'Please tighten the promo wording' });
  await badge(B, 'Draft');
  await A.reload(); await badge(A, 'Draft');
  await A.getByRole('button', { name: 'Submit for approval' }).click(); await confirmDialog(A, 'Submit for approval');
  await badge(A, 'Pending Approval');

  // the submitter cannot approve (server rule surfaced); a different admin approves with step-up
  await A.getByRole('button', { name: 'Approve', exact: true }).click(); await confirmDialog(A, 'Approve', { stepUp: STAFF });
  await expect(A.getByText(/submitter cannot approve/i).first()).toBeVisible({ timeout: 15_000 });
  expect((await (await api(STAFF)).get(`/admin/campaigns/${campaignId}`)).status).toBe('PENDING_APPROVAL');
  await B.reload(); await B.getByRole('button', { name: 'Approve', exact: true }).click(); await confirmDialog(B, 'Approve', { stepUp: STAFF2 });
  await badge(B, 'Active');
  expect((await (await api(STAFF)).get(`/admin/campaigns/${campaignId}`)).approvedAt).toBeTruthy();

  // pause / resume
  await B.getByRole('button', { name: 'Pause' }).click(); await confirmDialog(B, 'Pause', { reason: 'E2E pause' });
  await badge(B, 'Paused');
  await B.getByRole('button', { name: 'Resume' }).click(); await confirmDialog(B, 'Resume');
  await badge(B, 'Active');
});

const row = (p: Page, text: string) => p.getByRole('row').filter({ hasText: text });
const participants = async () => (await (await api(STAFF)).get(`/admin/campaigns/${campaignId}/participants`)) as Array<{ id: string; status: string; terms: { fixedPerConversionMinor?: number }; publisher: { displayName: string }; submissions: Array<{ id: string; status: string; publishedUrl: string | null; reviewNotes: string | null }> }>;
let aff1: Awaited<ReturnType<typeof activeAffiliate>>; let aff1Page: Page; let aff1Link = '';

test('2. participants: invite, accept in portal, approve with terms, reject; content review cycle; link list + revoke', async ({ browser }) => {
  test.skip(!!process.env.SKIP_EARLY, 'iteration shortcut');
  const a = await api(STAFF); const b = await api(STAFF2);
  const c1 = await browser.newContext(); ctxs.push(c1); aff1Page = await c1.newPage();
  aff1 = await activeAffiliate(aff1Page, a, b);
  const c2 = await browser.newContext(); ctxs.push(c2); const aff2Page = await c2.newPage();
  const aff2 = await activeAffiliate(aff2Page, a, b);

  await A.goto(`/admin/campaigns/${campaignId}`);
  await tab(A, /Participants/);
  for (const x of [aff1, aff2]) {
    await A.getByRole('button', { name: 'Invite publisher' }).click();
    await A.getByRole('dialog').getByLabel('Or paste publisher UUID').fill(x.id);
    await A.getByRole('dialog').getByRole('button', { name: 'Invite', exact: true }).click();
    await toast(A, 'Publisher invited');
  }
  await expect(row(A, aff1.aff.displayName)).toContainText('Invited');
  // affiliate 1 accepts in the portal
  await aff1Page.goto('/portal/campaigns');
  await aff1Page.getByRole('button', { name: /accept invitation/i }).first().click();
  await aff1Page.getByRole('dialog').getByRole('button', { name: 'Accept invitation' }).click();
  await toast(aff1Page, 'Invitation accepted');
  await expect.poll(async () => (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)?.status).toBe('APPLIED');
  // staff approves with a fixed per-conversion term of Rs 500 (= 50000 paise)
  await A.reload(); await tab(A, /Participants/);
  await row(A, aff1.aff.displayName).getByRole('button', { name: 'Decide' }).click();
  await A.getByRole('dialog').getByLabel(/Fixed commission per conversion/).fill('500');
  await A.getByRole('dialog').getByRole('button', { name: 'Record decision' }).click(); await toast(A, 'Decision recorded');
  let p1 = (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)!;
  expect(p1.status).toBe('APPROVED'); expect(p1.terms.fixedPerConversionMinor).toBe(50000);
  await expect(row(A, aff1.aff.displayName)).toContainText('₹500');
  // affiliate 2 is rejected
  await row(A, aff2.aff.displayName).getByRole('button', { name: 'Decide' }).click();
  await A.getByRole('dialog').getByLabel('Decision').selectOption('REJECTED');
  await A.getByRole('dialog').getByRole('button', { name: 'Record decision' }).click(); await toast(A, 'Decision recorded');
  await expect.poll(async () => (await participants()).find((p) => p.publisher.displayName === aff2.aff.displayName)!.status).toBe('REJECTED');
  await aff2Page.goto('/portal/campaigns'); await expect(aff2Page.getByText('Rejected').first()).toBeVisible();

  // content approval is required: link creation is refused until content is approved
  await aff1Page.goto('/portal/links');
  await aff1Page.getByRole('combobox', { name: /^Campaign/ }).selectOption({ index: 1 });
  await aff1Page.getByRole('combobox', { name: /Landing page/i }).selectOption({ index: 1 });
  await aff1Page.getByRole('button', { name: 'Create link' }).click();
  await expect(aff1Page.getByText(/needs approved content/i).first()).toBeVisible({ timeout: 15_000 });

  const submitContent = async (ref: string) => {
    if (!aff1Page.url().endsWith('/portal/content')) await aff1Page.goto('/portal/content');
    await aff1Page.getByLabel(/^Campaign/).selectOption({ index: 1 });
    await aff1Page.getByLabel(/Content link or description/).fill(ref);
    await aff1Page.getByLabel(/includes the required advertising disclosure/).check();
    await aff1Page.getByRole('button', { name: 'Submit for review' }).click();
    await toast(aff1Page, 'Submitted for review');
    await expect(aff1Page.getByText(ref)).toBeVisible();
  };
  const review = async (verdict: string, notes?: string) => {
    await A.goto(`/admin/campaigns/${campaignId}`); await tab(A, /Participants/);
    await row(A, aff1.aff.displayName).getByRole('button', { name: 'Review' }).first().click();
    await A.getByRole('dialog').getByLabel('Verdict').selectOption(verdict);
    if (notes) await A.getByRole('dialog').getByLabel(/^Notes/).fill(notes);
    await A.getByRole('dialog').getByRole('button', { name: 'Submit review' }).click(); await toast(A, 'Review recorded');
  };
  await submitContent('https://draft.example.test/one');
  await review('REVISION_REQUESTED', 'Add the disclosure to the first line');
  let subs = (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)!.submissions;
  expect(subs.map((s) => s.status)).toEqual(['REVISION_REQUESTED']); expect(subs[0]!.reviewNotes).toContain('disclosure');
  await submitContent('https://draft.example.test/two');
  await review('REJECTED', 'Misleading claim about approval');
  await submitContent('https://draft.example.test/three');
  await review('APPROVED');
  subs = (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)!.submissions;
  expect(subs.map((s) => s.status).sort()).toEqual(['APPROVED', 'REJECTED', 'REVISION_REQUESTED']);
  // same SPA session (the portal keeps submitted rows only in memory): add the published URL to the approved one
  const card = aff1Page.locator('div').filter({ hasText: 'draft.example.test/three' }).filter({ has: aff1Page.getByRole('button', { name: 'Add published URL' }) }).last();
  await card.getByRole('button', { name: 'Add published URL' }).click();
  await card.getByLabel(/Published URL/).fill('http://insecure.example.test/x');
  await card.getByRole('button', { name: 'Save' }).click();
  await expect(card.getByText(/https/i).first()).toBeVisible();
  await card.getByLabel(/Published URL/).fill('https://published.example.test/post/1');
  await card.getByRole('button', { name: 'Save' }).click(); await toast(aff1Page, 'Published URL saved');
  subs = (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)!.submissions;
  expect(subs.find((s) => s.status === 'APPROVED')!.publishedUrl).toBe('https://published.example.test/post/1');

  // approved content unlocks link creation
  await aff1Page.goto('/portal/links');
  await aff1Page.getByRole('combobox', { name: /^Campaign/ }).selectOption({ index: 1 });
  await aff1Page.getByRole('combobox', { name: /Landing page/i }).selectOption({ index: 1 });
  await aff1Page.getByRole('button', { name: 'Create link' }).click();
  const short = await aff1Page.getByText(/\/r\/[A-Za-z0-9]{8,16}/).first().innerText({ timeout: 15_000 });
  aff1Link = short.match(/\/r\/([A-Za-z0-9]{8,16})/)![1]!;

  // staff sees the link in the campaign Links tab (valid/all clicks), revokes it; the redirect then falls back to '/'
  const origin = new URL(API).origin;
  const hit = await fetch(`${origin}/r/${aff1Link}`, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' } });
  expect(hit.status).toBe(302); expect(new URL(hit.headers.get('location')!).pathname).toBe('/personal-loan');
  await A.goto(`/admin/campaigns/${campaignId}`); await tab(A, 'Links');
  await expect(row(A, aff1Link)).toContainText(aff1.aff.displayName);
  await expect(row(A, aff1Link)).toContainText('Active');
  await row(A, aff1Link).getByRole('button', { name: 'Revoke' }).click();
  await confirmDialog(A, 'Revoke'); await toast(A, 'Link revoked');
  await expect(row(A, aff1Link)).toContainText('Revoked');
  await expect(row(A, aff1Link).getByRole('button', { name: 'Revoke' })).toHaveCount(0);
  await expect.poll(async () => { const r = await fetch(`${origin}/r/${aff1Link}`, { redirect: 'manual' }); return new URL(r.headers.get('location')!).pathname; }, { timeout: 30_000 }).toBe('/');
});

test('2b. remove participant, cancel the campaign (step-up) and archive it', async () => {
  test.skip(!!process.env.SKIP_EARLY, 'iteration shortcut');
  await B.goto(`/admin/campaigns/${campaignId}`); await tab(B, /Participants/);
  await row(B, aff1.aff.displayName).getByRole('button', { name: 'Decide' }).click();
  await B.getByRole('dialog').getByLabel('Decision').selectOption('REMOVED');
  await B.getByRole('dialog').getByRole('button', { name: 'Record decision' }).click(); await toast(B, 'Decision recorded');
  await expect.poll(async () => (await participants()).find((p) => p.publisher.displayName === aff1.aff.displayName)!.status).toBe('REMOVED');
  await aff1Page.goto('/portal/campaigns'); await expect(aff1Page.getByText('Removed').first()).toBeVisible();
  await B.getByRole('button', { name: 'Cancel campaign' }).click();
  await confirmDialog(B, 'Cancel campaign', { reason: 'E2E cancel', stepUp: STAFF2 });
  await badge(B, 'Cancelled');
  await B.getByRole('button', { name: 'Archive' }).click(); await confirmDialog(B, 'Archive');
  await badge(B, 'Archived');
  expect((await (await api(STAFF)).get(`/admin/campaigns/${campaignId}`)).status).toBe('ARCHIVED');
});

/** Test setup through the API: an ACTIVE campaign (no content approval) with one landing page and a published product. */
async function liveCampaign(extra: Record<string, unknown> = {}) {
  const a = await api(STAFF); const b = await api(STAFF2);
  const prods = await a.get('/admin/products?pageSize=1&status=PUBLISHED');
  const cd = `LV${uniq()}${Math.floor(Math.random() * 900 + 100)}`;
  const camp = await a.post('/admin/campaigns', { code: cd, name: `Live ${cd}`, startsAt: new Date(Date.now() - 3600_000).toISOString(), endsAt: new Date(Date.now() + 30 * 864e5).toISOString(), complianceNotes: 'E2E', requiresContentApproval: false, ...extra });
  await a.post(`/admin/campaigns/${camp.id}/landing-pages`, { path: '/loans', label: 'PL' });
  await a.put(`/admin/campaigns/${camp.id}/products`, { productIds: [prods[0].id] });
  await a.post(`/admin/campaigns/${camp.id}/submit`);
  await b.stepUp(); await b.post(`/admin/campaigns/${camp.id}/approve`);
  return { id: camp.id as string, code: cd, productId: prods[0].id as string };
}
async function joinCampaign(camp: { id: string }, aff: { id: string }, terms?: object) {
  const a = await api(STAFF);
  const part = await a.post(`/admin/campaigns/${camp.id}/participants`, { publisherId: aff.id, ...(terms ? { terms } : {}) });
  await a.post(`/admin/campaigns/participants/${part.id}/decision`, { decision: 'APPROVED', ...(terms ? { terms } : {}) });
}
async function portalLink(page: Page) {
  await page.goto('/portal/links');
  await page.getByRole('combobox', { name: /^Campaign/ }).selectOption({ index: 1 });
  await page.getByRole('combobox', { name: /Landing page/i }).selectOption({ index: 1 });
  const created = page.waitForResponse((r) => r.url().endsWith('/portal/links') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Create link' }).click();
  const res = await created; expect(res.status()).toBe(201);
  const code = (await res.json()).data.code as string;
  await expect(page.getByText(new RegExp(`/r/${code}`)).first()).toBeVisible({ timeout: 15_000 });
  return code;
}
const redirectPath = async (code: string) => new URL((await fetch(`${new URL(API).origin}/r/${code}`, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' } })).headers.get('location')!).pathname;
const publisherStatus = async (id: string) => (await (await api(STAFF)).get(`/admin/publishers/${id}`)) as { status: string; statusReason: string | null };

test('3. publisher admin actions: reject, suspend (links die), reactivate, terminate with reasons', async ({ browser }) => {
  test.skip(!!process.env.SKIP_EARLY, 'iteration shortcut');
  const a = await api(STAFF); const b = await api(STAFF2);
  // reject: a fresh registration
  const { newAffiliate } = await import('./helpers');
  const rj = newAffiliate();
  const reg = await fetch(`${API}/portal/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rj) });
  expect(reg.status).toBe(201);
  const rjId = (await a.get(`/admin/publishers?q=${encodeURIComponent(rj.displayName)}`))[0].id as string;
  await B.goto(`/admin/publishers/${rjId}`);
  await B.getByRole('button', { name: 'Reject', exact: true }).click();
  const dlg = B.getByRole('dialog');
  await dlg.locator('textarea').fill('abc');
  await expect(dlg.getByRole('button', { name: 'Reject', exact: true })).toBeDisabled(); // reason needs 5+ characters
  await confirmDialog(B, 'Reject', { reason: 'Unverifiable traffic sources', stepUp: STAFF2 });
  await badge(B, 'Rejected');
  expect(await publisherStatus(rjId)).toMatchObject({ status: 'REJECTED', statusReason: 'Unverifiable traffic sources' });
  // the rejected applicant cannot sign in to the portal
  const cr = await browser.newContext(); ctxs.push(cr); const pr = await cr.newPage();
  await pr.goto('/portal/login'); await pr.getByLabel('Email').fill(rj.email); await pr.getByLabel('Password').fill(rj.password);
  await pr.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(pr).not.toHaveURL(/\/portal\/dashboard/); await expect(pr.getByText(/invalid email or password/i).first()).toBeVisible();

  // suspend / reactivate / terminate an active affiliate that owns a live link
  const camp = await liveCampaign();
  const cs = await browser.newContext(); ctxs.push(cs); const ps = await cs.newPage();
  const x = await activeAffiliate(ps, a, b);
  await joinCampaign(camp, x);
  const link = await portalLink(ps);
  expect(await redirectPath(link)).toBe('/loans');
  await C.goto(`/admin/publishers/${x.id}`);
  await C.getByRole('button', { name: 'Suspend', exact: true }).click();
  await confirmDialog(C, 'Suspend', { reason: 'Policy review pending', stepUp: STAFF3 });
  await badge(C, 'Suspended');
  expect(await publisherStatus(x.id)).toMatchObject({ status: 'SUSPENDED', statusReason: 'Policy review pending' });
  await expect.poll(() => redirectPath(link), { timeout: 30_000 }).toBe('/'); // links die
  await C.getByRole('button', { name: 'Activate', exact: true }).click(); await confirmDialog(C, 'Activate', { stepUp: STAFF3 });
  await badge(C, 'Active');
  expect((await publisherStatus(x.id)).status).toBe('ACTIVE');
  expect(await redirectPath(link)).toBe('/'); // reactivation does not restore revoked links
  await ps.goto('/portal/links'); await expect(ps.getByText('Revoked').first()).toBeVisible();
  const link2 = await portalLink(ps); // a brand new link works again
  await expect.poll(() => redirectPath(link2), { timeout: 30_000 }).toBe('/loans'); // server-side link cache lags up to ~15s
  await C.getByRole('button', { name: 'Terminate', exact: true }).click();
  await confirmDialog(C, 'Terminate', { reason: 'Confirmed fraudulent traffic', stepUp: STAFF3 });
  await badge(C, 'Terminated');
  expect(await publisherStatus(x.id)).toMatchObject({ status: 'TERMINATED', statusReason: 'Confirmed fraudulent traffic' });
  await expect.poll(() => redirectPath(link2), { timeout: 30_000 }).toBe('/');
  await expect(C.getByRole('button', { name: /Activate|Suspend|Terminate/ })).toHaveCount(0);
});

// ───────────────────────── money chain ─────────────────────────
type Aff = Awaited<ReturnType<typeof activeAffiliate>>;
const money = { partnerId: '', partnerPublicId: '', slug: '', productId: '' };
async function initMoney() {
  if (money.slug) return;
  const a = await api(STAFF);
  const prod = (await a.get('/admin/products?pageSize=1&status=PUBLISHED'))[0];
  const lender = (await a.get('/admin/partners?pageSize=50')).find((p: { publicId: string }) => p.publicId === 'prt_devlender01');
  Object.assign(money, { slug: prod.slug, productId: prod.id, partnerId: lender.id, partnerPublicId: lender.publicId });
}

async function settingSet(key: string, value: unknown) {
  const a = await api(STAFF); const b = await api(STAFF2);
  await a.stepUp();
  const r = await a.put(`/admin/settings/${key}`, { value });
  if (r && r.applied === false) { await b.stepUp(); await b.post(`/admin/approvals/${r.approvalId}/approve`); }
}
const leadIdOf = (publicId: string) => (sql('select id from leads where public_id=$1', [publicId])[0] as { id: string }).id;
async function publicLead(clickId: string, phone?: string) {
  const mobile = phone ?? `9${Math.floor(100000000 + Math.random() * 899999999)}`;
  const r = await fetch(`${API}/leads`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productSlug: money.slug, name: 'E2E Customer', phone: mobile, city: 'Pune', clickId, consents: [{ purpose: 'LEAD_SUBMISSION', version: 1, granted: true }, { purpose: 'PARTNER_SHARING', version: 1, granted: true }, { purpose: 'MARKETING_COMMS', version: 1, granted: false }] }) });
  expect(r.status).toBe(202);
  return (await r.json()).data.reference as string;
}
const clickFor = async (code: string) => {
  const r = await fetch(`${new URL(API).origin}/r/${code}`, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120 Safari/537.36' } });
  return new URL(r.headers.get('location')!).searchParams.get('fin_ref')!;
};
const leadStatus = (publicId: string) => (sql('select status from leads where public_id=$1', [publicId])[0] as { status: string }).status;
async function advanceLead(publicId: string, path: string[]) {
  const a = await api(STAFF); const id = leadIdOf(publicId);
  for (const to of path) { if (leadStatus(publicId) === to) continue; await a.post(`/admin/leads/${id}/status`, { to }); }
}
const waitConversions = (publicId: string, n: number) => expect.poll(() => sql("select 1 from conversion_events c join leads l on l.id=c.lead_id where l.public_id=$1 and c.type='PARTNER_CONFIRMED' and c.status='VALID'", [publicId]).length, { timeout: 60_000 }).toBe(n);

test('4a. money setup: settings (via approval), partner contract/integration/offer', async () => {
  test.skip(!!process.env.SKIP_SETUP, 'already set up');
  await initMoney();
  const a = await api(STAFF);
  await settingSet('compliance.regulated_lending_referrals_enabled', true);
  await settingSet('commissions.hold_days', 1);
  const prod = { id: money.productId }; const lender = { id: money.partnerId };
  await a.stepUp();
  await a.post(`/admin/partners/${lender.id}/contracts`, { reference: 'E2E-CONTRACT', effectiveFrom: new Date(Date.now() - 864e5).toISOString() });
  await a.put(`/admin/partners/${lender.id}/integrations/lead_submission`, { adapter: 'simulator', mode: 'SIMULATOR', config: {}, webhookSecret: PARTNER_SECRET });
  await a.post(`/admin/partners/${lender.id}/integrations/lead_submission/activate`);
  await a.put(`/admin/partners/${lender.id}/products/${prod.id}`, { approved: true });
  const sets = await a.get('/admin/settings');
  const val = (k: string) => (sets as Array<{ key: string; value: unknown }>).find((x) => x.key === k)?.value;
  expect(val('commissions.hold_days')).toBe(1); expect(val('compliance.regulated_lending_referrals_enabled')).toBe(true);
});

const PATH_TO_INTERESTED = ['CONSENT_VERIFIED', 'ASSIGNED', 'CONTACTED', 'INTERESTED'];
/** Real partner journey: staff submits the INTERESTED lead, partner events (signed) move it to APPROVED -> qualifying conversion. */
async function partnerJourney(ref: string, amountMinor = 5_000_000) {
  const a = await api(STAFF);
  await advanceLead(ref, PATH_TO_INTERESTED);
  await a.stepUp().catch(() => undefined);
  await a.post(`/admin/leads/${leadIdOf(ref)}/submit-to-partner`, { partnerId: money.partnerId });
  await expect.poll(() => leadStatus(ref), { timeout: 60_000 }).toMatch(/^PARTNER_(SUBMITTED|ACCEPTED)$/); // the simulator adapter may accept at once
  for (const [i, type] of ['ACCEPTED', 'APPLICATION_STARTED', 'APPLICATION_COMPLETED', 'APPROVED'].entries()) {
    const r = await partnerEvent(money.partnerPublicId, { eventId: `e2e-${ref}-${i}`, type, leadRef: ref, ...(type === 'APPROVED' ? { amountMinor } : {}) });
    expect(r.status).toBe(202);
    expect(r.body?.data?.result).toMatch(type === 'ACCEPTED' ? /^(APPLIED|STALE)$/ : /^APPLIED$/); // the simulator may already have accepted
  }
  await waitConversions(ref, 1);
}
const commissionOf = async (ref: string) => {
  await expect.poll(() => sql('select 1 from commissions c join conversion_events e on e.id=c.conversion_id join leads l on l.id=e.lead_id where l.public_id=$1', [ref]).length, { timeout: 60_000 }).toBe(1);
  return sql('select c.id, c.status, c.amount_minor::text as amount from commissions c join conversion_events e on e.id=c.conversion_id join leads l on l.id=e.lead_id where l.public_id=$1', [ref])[0] as { id: string; status: string; amount: string };
};
let X: Aff; let XPage: Page; let campP = { id: '', code: '', productId: '' }; let xLink = ''; let ref1 = ''; let ref2 = ''; let ref3 = '';

test('4b. enquiry via real tracking link -> signed partner events -> qualifying conversion and confirmed commission in the staff UI', async ({ browser }) => {
  await initMoney();
  const a = await api(STAFF); const b = await api(STAFF2);
  const cx = await browser.newContext(); ctxs.push(cx); XPage = await cx.newPage();
  X = await activeAffiliate(XPage, a, b);
  campP = await liveCampaign();
  await joinCampaign(campP, X, { fixedPerConversionMinor: 60000 });
  xLink = await portalLink(XPage);

  // the customer follows the real /r/:code redirect, lands on the site with fin_ref, then fills the enquiry form
  const cc = await browser.newContext(); ctxs.push(cc); const cust = await cc.newPage();
  await cust.goto(`${new URL(API).origin}/r/${xLink}`);
  await expect(cust).toHaveURL(/\/loans\?.*fin_ref=[0-9a-z]{16}/);
  await cust.goto(`/enquire/${money.slug}`);
  await cust.getByLabel(/^Full name/).fill('E2E Chain Customer');
  await cust.getByLabel(/^Mobile number/).fill(`9${Math.floor(100000000 + Math.random() * 899999999)}`);
  await cust.getByLabel(/^City/).fill('Pune');
  await cust.getByRole('button', { name: 'Continue' }).click();
  await cust.getByLabel('I have read and agree to the above').check();
  await cust.getByLabel(/Partner Sharing/i).check();
  const created = cust.waitForResponse((r) => r.url().endsWith('/leads') && r.request().method() === 'POST');
  await cust.getByRole('button', { name: 'Submit enquiry' }).click();
  const res = await created; expect(res.status()).toBe(202);
  ref1 = (await res.json()).data.reference;
  await expect(cust.getByText(ref1)).toBeVisible();
  expect((await res.request().postDataJSON()).clickId).toMatch(/^[0-9a-z]{16}$/);
  await expect.poll(() => sql("select a.method, a.fraud_flag from attribution_records a join leads l on l.id=a.lead_id where l.public_id=$1", [ref1]), { timeout: 60_000 }).toEqual([{ method: 'CLICK', fraud_flag: null }]);

  await partnerJourney(ref1);
  const cm = await commissionOf(ref1);
  expect(cm).toMatchObject({ status: 'CONFIRMED', amount: '60000' }); // participant fixed term overrides rules, confirmed automatically for a partner-confirmed trigger

  // staff UI: conversions list shows the qualifying conversion
  await A.goto(`/admin/conversions?publisherId=${X.id}`);
  const crow = A.getByRole('row').filter({ hasText: ref1 }).filter({ hasText: 'Partner Confirmed' });
  await expect(crow).toContainText('qualifying'); await expect(crow).toContainText('Valid');
  // commission detail: calculation + ledger with exact money
  await A.goto(`/admin/commissions/${cm.id}`);
  await expect(A.getByText('Participant Terms').first()).toBeVisible();
  await expect(A.getByText('₹600.00').first()).toBeVisible();
  const ledger = A.getByRole('table', { name: 'Ledger' }).or(A.getByRole('table').last());
  await expect(ledger.getByRole('row').filter({ hasText: 'Confirmation' })).toContainText('+₹600.00');
  const detail = await a.get(`/admin/commissions/${cm.id}`);
  expect(detail.ledger.map((l: { bucket: string; entryType: string; amountMinor: string }) => [l.bucket, l.entryType, l.amountMinor])).toEqual([['PENDING', 'CONFIRMATION', '60000']]);
  const hold = (sql('select hold_until from commissions where id=$1', [cm.id])[0] as { hold_until: string }).hold_until;
  expect(new Date(hold).getTime() - Date.now()).toBeGreaterThan(20 * 3600_000);
  // the affiliate sees the commission as confirmed/in hold in the portal
  await XPage.goto('/portal/commissions'); await expect(XPage.getByText('₹600').first()).toBeVisible();
});

let campQ = { id: '', code: '', productId: '' }; let Z: Aff; let qZ = { id: '', ref: '' };
const statusOf = (id: string) => (sql('select status, status_reason from commissions where id=$1', [id])[0] as { status: string; status_reason: string | null });

test('4c. webhook auth; manual validation: validate, reject with reason, UNDER_VALIDATION needs a rule; reverse a conversion (step-up)', async ({ browser }) => {
  await initMoney();
  const a = await api(STAFF); const b = await api(STAFF2);
  // signed-webhook negatives: wrong secret, stale timestamp, unknown partner
  expect((await partnerEvent(money.partnerPublicId, { eventId: 'bad-sig-1234', type: 'APPROVED', leadRef: 'x' }, 'wrong-secret-wrong-secret-wrong-secret')).status).toBe(401);
  expect((await partnerEvent(money.partnerPublicId, { eventId: 'stale-ts-1234', type: 'APPROVED', leadRef: 'x' }, PARTNER_SECRET, -3600)).status).toBe(401);
  expect((await partnerEvent('prt_doesnotexist', { eventId: 'unknown-1234', type: 'APPROVED', leadRef: 'x' })).status).toBe(401);

  // campaign Q: QUALIFIED_LEAD is the qualifying event (manual validation), Y has a fixed term, Z does not
  campQ = await liveCampaign({ qualifyingEvent: 'QUALIFIED_LEAD' });
  const cy = await browser.newContext(); ctxs.push(cy); const py = await cy.newPage(); const Y = await activeAffiliate(py, a, b);
  const cz = await browser.newContext(); ctxs.push(cz); const pz = await cz.newPage(); Z = await activeAffiliate(pz, a, b);
  await joinCampaign(campQ, Y, { fixedPerConversionMinor: 30000 });
  await joinCampaign(campQ, Z);
  const ly = await portalLink(py); const lz = await portalLink(pz);
  const mk = async (code: string) => { const ref = await publicLead(await clickFor(code)); await expect.poll(() => sql('select 1 from attribution_records a join leads l on l.id=a.lead_id where l.public_id=$1', [ref]).length, { timeout: 60_000 }).toBe(1); await advanceLead(ref, ['CONSENT_VERIFIED', 'ASSIGNED', 'CONTACTED']); return ref; };
  const q1 = await mk(ly); const q2 = await mk(ly); const q3 = await mk(lz);
  const c1 = await commissionOf(q1); const c2 = await commissionOf(q2); const c3 = await commissionOf(q3);
  expect(c1).toMatchObject({ status: 'PENDING', amount: '30000' }); expect(c2).toMatchObject({ status: 'PENDING', amount: '30000' });
  expect(c3).toMatchObject({ status: 'UNDER_VALIDATION', amount: '0' });
  qZ = { id: c3.id, ref: q3 };

  // validate c1 in the UI
  await A.goto(`/admin/commissions/${c1.id}`);
  await A.getByRole('button', { name: 'Validate', exact: true }).click(); await confirmDialog(A, 'Validate');
  await expect.poll(() => statusOf(c1.id).status).toBe('CONFIRMED');
  await expect(A.getByRole('table', { name: 'Ledger' }).getByRole('row').filter({ hasText: 'Confirmation' })).toContainText('+₹300.00');
  // reject c2 with a reason
  await A.goto(`/admin/commissions/${c2.id}`);
  await A.getByRole('button', { name: 'Reject', exact: true }).click();
  await A.getByRole('dialog').locator('textarea').fill('abc');
  await expect(A.getByRole('dialog').getByRole('button', { name: 'Reject', exact: true })).toBeDisabled();
  await confirmDialog(A, 'Reject', { reason: 'Duplicate of an earlier enquiry' });
  await expect.poll(() => statusOf(c2.id).status).toBe('REJECTED');
  await expect(A.getByText('No ledger entries')).toBeVisible();
  // UNDER_VALIDATION with no rule: validate is disabled, recalculate refuses
  await A.goto(`/admin/commissions/${c3.id}`);
  await expect(A.getByText('Under validation').first()).toBeVisible();
  await expect(A.getByRole('button', { name: 'Validate', exact: true })).toBeDisabled();
  await A.getByRole('button', { name: 'Recalculate' }).click(); await confirmDialog(A, 'Recalculate');
  await expect(A.getByText(/No rule applies yet/i).first()).toBeVisible({ timeout: 15_000 });
  expect(statusOf(c3.id).status).toBe('UNDER_VALIDATION');

  // reverse a partner-confirmed conversion through the UI (step-up); the commission is reversed asynchronously
  ref2 = await publicLead(await clickFor(xLink));
  await expect.poll(() => sql('select 1 from attribution_records a join leads l on l.id=a.lead_id where l.public_id=$1', [ref2]).length, { timeout: 60_000 }).toBe(1);
  await partnerJourney(ref2);
  const cm2 = await commissionOf(ref2);
  expect(cm2).toMatchObject({ status: 'CONFIRMED', amount: '60000' });
  await B.goto(`/admin/conversions?publisherId=${X.id}`);
  const r2 = B.getByRole('row').filter({ hasText: ref2 }).filter({ hasText: 'Partner Confirmed' });
  await r2.getByRole('button', { name: 'Reverse' }).click();
  await B.getByRole('dialog').locator('textarea').fill('abc');
  await expect(B.getByRole('dialog').getByRole('button', { name: 'Reverse', exact: true })).toBeDisabled();
  await confirmDialog(B, 'Reverse', { reason: 'Customer cancelled the loan', stepUp: STAFF2 });
  await expect(r2).toContainText('Reversed', { timeout: 15_000 });
  await expect.poll(() => statusOf(cm2.id).status, { timeout: 60_000 }).toBe('REVERSED');
  const det = await a.get(`/admin/commissions/${cm2.id}`);
  expect(det.ledger.map((l: { entryType: string; amountMinor: string }) => [l.entryType, l.amountMinor])).toEqual([['CONFIRMATION', '60000'], ['REVERSAL', '-60000']]);
  await B.goto(`/admin/commissions/${cm2.id}`);
  await expect(B.getByRole('table', { name: 'Ledger' }).getByRole('row').filter({ hasText: 'Reversal' })).toContainText('₹600.00');

  // one more good conversion for X: this is the money that later becomes payable
  ref3 = await publicLead(await clickFor(xLink));
  await expect.poll(() => sql('select 1 from attribution_records a join leads l on l.id=a.lead_id where l.public_id=$1', [ref3]).length, { timeout: 60_000 }).toBe(1);
  await partnerJourney(ref3);
  expect(await commissionOf(ref3)).toMatchObject({ status: 'CONFIRMED', amount: '60000' });
});

const approvalStatus = (id: string) => (sql('select status from approval_requests where id=$1', [id])[0] as { status: string }).status;
const latestApprovalId = () => (sql("select id from approval_requests order by requested_at desc limit 1")[0] as { id: string }).id;
async function proposeRuleUi(p: Page, name: string, fixedRupees: string) {
  await p.goto('/admin/commission-rules');
  await p.getByRole('button', { name: 'Propose rule' }).click();
  const d = p.getByRole('dialog');
  await d.getByLabel(/^Name/).fill(name);
  await d.getByLabel(/^Trigger/).selectOption('QUALIFIED_LEAD');
  await d.getByLabel(/^Model/).selectOption('FIXED');
  await d.getByLabel(/^Fixed amount/).fill(fixedRupees);
  await d.getByLabel(/^Effective from/).fill(formatLocal(new Date(Date.now() - 120_000)));
  await d.getByRole('button', { name: 'Submit proposal' }).click();
  await stepUpIfAsked(p, STAFF);
  await expect(p.getByText('Proposal submitted for approval')).toBeVisible({ timeout: 15_000 });
  return latestApprovalId();
}

test('5. rules and adjustments are maker-checker: propose, SoD, approve (step-up), reject, cancel; the approved rule prices an UNDER_VALIDATION commission', async () => {
  await initMoney();
  // propose a rule (A); it is pending and not in the list
  const ruleName = `E2E QL rule ${uniq()}`;
  const ap1 = await proposeRuleUi(A, ruleName, '123.45');
  expect(approvalStatus(ap1)).toBe('PENDING');
  await expect(A.getByRole('row').filter({ hasText: ruleName })).toHaveCount(0);
  await A.goto('/admin/approvals');
  await expect(A.getByRole('row').filter({ hasText: ruleName })).toContainText('Pending');
  // maker cannot decide: the UI offers only "cancel my request", and the server refuses a direct attempt
  await A.goto(`/admin/approvals/${ap1}`);
  await expect(A.getByText('This is your own request')).toBeVisible();
  await expect(A.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  const a = await api(STAFF); await a.stepUp();
  await expect(a.post(`/admin/approvals/${ap1}/approve`)).rejects.toThrow(/403.*cannot decide your own/i);
  expect(approvalStatus(ap1)).toBe('PENDING');
  // a different admin approves with step-up -> the rule is listed with the exact amount
  await B.goto(`/admin/approvals/${ap1}`);
  await expect(B.getByText('₹123.45')).toBeVisible();
  await B.getByRole('button', { name: 'Approve', exact: true }).click();
  await B.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click(); await stepUpIfAsked(B, STAFF2);
  await expect.poll(() => approvalStatus(ap1), { timeout: 20_000 }).toBe('APPROVED');
  await B.goto('/admin/commission-rules');
  const ruleRow = B.getByRole('row').filter({ hasText: ruleName });
  await expect(ruleRow).toContainText('₹123.45'); await expect(ruleRow).toContainText('Qualified Lead');
  expect((sql("select fixed_minor::text as f, active from commission_rules where name=$1", [ruleName])[0])).toEqual({ f: '12345', active: true });

  // the approved rule now prices Z's UNDER_VALIDATION commission: recalculate -> validate
  await C.goto(`/admin/commissions/${qZ.id}`);
  await C.getByRole('button', { name: 'Recalculate' }).click(); await confirmDialog(C, 'Recalculate');
  await expect.poll(() => (sql('select amount_minor::text as a from commissions where id=$1', [qZ.id])[0] as { a: string }).a).toBe('12345');
  await expect(C.getByText('₹123.45').first()).toBeVisible();
  await C.getByRole('button', { name: 'Validate', exact: true }).click(); await confirmDialog(C, 'Validate');
  await expect.poll(() => statusOf(qZ.id).status).toBe('CONFIRMED');

  // ending a rule is immediate (not maker-checker, step-up): afterwards it no longer prices new commissions
  await B.goto('/admin/commission-rules');
  await B.getByRole('row').filter({ hasText: ruleName }).getByRole('button', { name: 'End' }).click();
  await B.getByRole('dialog').getByLabel('Ends at').fill(formatLocal(new Date(Date.now() - 60_000)));
  await B.getByRole('dialog').getByRole('button', { name: 'End rule' }).click(); await stepUpIfAsked(B, STAFF2);
  await expect.poll(() => (sql('select effective_to is not null as ended from commission_rules where name=$1', [ruleName])[0] as { ended: boolean }).ended, { timeout: 20_000 }).toBe(true);
  await expect(B.getByRole('row').filter({ hasText: ruleName })).toContainText('Cancelled');

  // propose + reject (needs a note of 5+ chars)
  const rejName = `E2E rejected rule ${uniq()}`;
  const ap2 = await proposeRuleUi(A, rejName, '999');
  await B.goto(`/admin/approvals/${ap2}`);
  await B.getByRole('button', { name: 'Reject', exact: true }).click();
  await B.getByRole('dialog').locator('textarea').fill('abc');
  await expect(B.getByRole('dialog').getByRole('button', { name: 'Reject', exact: true })).toBeDisabled();
  await confirmDialog(B, 'Reject', { reason: 'Rate is too high for this trigger', stepUp: STAFF2 });
  await expect.poll(() => approvalStatus(ap2), { timeout: 20_000 }).toBe('REJECTED');
  await B.goto('/admin/commission-rules'); await expect(B.getByRole('row').filter({ hasText: rejName })).toHaveCount(0);

  // propose + cancel own request
  const canName = `E2E cancelled rule ${uniq()}`;
  const ap3 = await proposeRuleUi(A, canName, '777');
  await A.goto(`/admin/approvals/${ap3}`);
  await A.getByRole('button', { name: 'Cancel my request' }).click(); await confirmDialog(A, 'Cancel request');
  await expect.poll(() => approvalStatus(ap3), { timeout: 20_000 }).toBe('CANCELLED');
  await A.goto('/admin/commission-rules'); await expect(A.getByRole('row').filter({ hasText: canName })).toHaveCount(0);

  // ledger adjustment: -Rs 20 from Z's held balance, proposed by A, approved by C (step-up)
  const before = await a.get(`/admin/publishers/${Z.id}/ledger`);
  expect(before.balances).toEqual({ pendingMinor: '12345', payableMinor: '0' });
  await A.goto('/admin/commission-rules');
  await A.getByRole('button', { name: 'Propose adjustment' }).click();
  const d = A.getByRole('dialog');
  await d.getByLabel('Publisher').selectOption({ label: Z.aff.displayName });
  await d.getByLabel(/^Amount/).fill('-20');
  await d.getByLabel('Bucket').selectOption('PENDING');
  await d.getByLabel(/^Reason/).fill('E2E goodwill correction');
  await d.getByRole('button', { name: 'Submit proposal' }).click(); await stepUpIfAsked(A, STAFF);
  await expect(A.getByText('Proposal submitted for approval')).toBeVisible({ timeout: 15_000 });
  const ap4 = latestApprovalId();
  expect((await a.get(`/admin/publishers/${Z.id}/ledger`)).balances.pendingMinor).toBe('12345'); // nothing applied yet
  await C.goto(`/admin/approvals/${ap4}`);
  await expect(C.getByText('-₹20.00').or(C.getByText('₹-20.00')).first()).toBeVisible();
  await C.getByRole('button', { name: 'Approve', exact: true }).click();
  await C.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click(); await stepUpIfAsked(C, STAFF3);
  await expect.poll(() => approvalStatus(ap4), { timeout: 20_000 }).toBe('APPROVED');
  const after = await a.get(`/admin/publishers/${Z.id}/ledger`);
  expect(after.balances).toEqual({ pendingMinor: '10345', payableMinor: '0' });
  expect(after.entries.map((e: { entryType: string; amountMinor: string }) => [e.entryType, e.amountMinor])).toContainEqual(['ADJUSTMENT', '-2000']);
  await C.goto(`/admin/publishers/${Z.id}`); await C.getByRole('tab', { name: 'Ledger' }).click();
  await expect(C.getByRole('row').filter({ hasText: 'Adjustment' })).toContainText('E2E goodwill correction');
});

const payoutRows = async (publisherId: string) => (await (await api(STAFF)).get(`/admin/payouts?publisherId=${publisherId}&pageSize=50`)) as Array<{ id: string; publicId: string; amountMinor: string; status: string; decisionNote: string | null; transactions: Array<{ status: string; providerRef: string | null }> }>;
const balances = async (publisherId: string) => (await (await api(STAFF)).get(`/admin/publishers/${publisherId}/ledger`)).balances as { pendingMinor: string; payableMinor: string };
const prow = (p: Page, text: string) => p.getByRole('row').filter({ hasText: text });
let payoutX1 = '';

test('6a. payout: hold release, profile (wrong password keeps the session), verify, request, review -> approve (SoD) -> batch (SoD) -> provider PAID', async () => {
  expect(X, 'needs test 4b').toBeTruthy();
  expect(await balances(X.id)).toEqual({ pendingMinor: '120000', payableMinor: '0' });
  // hold period: advance holdUntil in THIS isolated database (setup only); the 60s job then releases to PAYABLE
  sql("update commissions set hold_until = now() - interval '1 minute' where publisher_id = $1 and status = 'CONFIRMED'", [X.id]);
  await expect.poll(async () => (await balances(X.id)).payableMinor, { timeout: 180_000, intervals: [5000] }).toBe('120000');
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '120000' });
  expect(sql("select count(*)::int as n from commissions where publisher_id=$1 and status='PAYABLE'", [X.id])).toEqual([{ n: 2 }]);

  await XPage.goto('/portal/payouts');
  await expect(XPage.getByText('₹1,200.00').first()).toBeVisible();
  await expect(XPage.getByRole('button', { name: 'Request payout' })).toBeDisabled(); // no verified payout details yet
  // wrong password: inline error, and the session survives (no logout / redirect)
  await XPage.getByRole('button', { name: 'Add details' }).click();
  const d = XPage.getByRole('dialog');
  await d.getByLabel(/^Beneficiary name/).fill('E2E Beneficiary');
  await d.getByLabel(/^Account number/).fill('123456789012');
  await d.getByLabel(/^IFSC/).fill('HDFC0001234');
  await d.getByLabel(/^Your password/).fill('definitely-the-wrong-password');
  await d.getByRole('button', { name: 'Save details' }).click();
  await expect(d.getByText('Password is incorrect')).toBeVisible({ timeout: 15_000 });
  await expect(XPage).toHaveURL(/\/portal\/payouts/);
  await d.getByLabel(/^Your password/).fill(X.aff.password);
  await d.getByRole('button', { name: 'Save details' }).click();
  await toast(XPage, 'Payout details saved');
  await expect(XPage.getByText('9012').first()).toBeVisible();
  await XPage.reload(); await expect(XPage).toHaveURL(/\/portal\/payouts/); await expect(XPage.getByText('₹1,200.00').first()).toBeVisible();
  await expect(XPage.getByRole('button', { name: 'Request payout' })).toBeDisabled(); // still unverified

  // admin reads the profile (masked) and verifies it (step-up)
  await C.goto(`/admin/publishers/${X.id}`); await C.getByRole('tab', { name: 'Payout profile' }).click();
  await expect(C.getByText('E2E Beneficiary')).toBeVisible(); await expect(C.locator('code').filter({ hasText: '9012' })).toBeVisible();
  await expect(C.getByText('123456789012')).toHaveCount(0);
  await C.getByRole('button', { name: 'Verify payout profile' }).click(); await confirmDialog(C, 'Verify', { stepUp: STAFF3 });
  await expect.poll(() => (sql('select verification from payout_profiles where publisher_id=$1', [X.id])[0] as { verification: string }).verification).toBe('VERIFIED');

  // the affiliate requests the whole payable balance
  await XPage.reload();
  await XPage.getByRole('button', { name: 'Request payout' }).click();
  await XPage.getByRole('dialog').getByRole('checkbox').check();
  await XPage.getByRole('dialog').getByRole('button', { name: 'Request payout' }).click();
  await toast(XPage, 'Payout of ₹1,200.00 requested');
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '0' }); // reserved
  const [p1] = await payoutRows(X.id); payoutX1 = p1!.id;
  expect(p1).toMatchObject({ amountMinor: '120000', status: 'REQUESTED' });
  await expect(XPage.getByRole('row').filter({ hasText: '₹1,200.00' })).toContainText('Requested');

  // review (A) -> A cannot approve -> approve (B, step-up) -> A cannot execute -> C executes
  await A.goto(`/admin/payouts?publisherId=${X.id}`);
  await prow(A, p1!.publicId).getByRole('button', { name: 'Review' }).click(); await confirmDialog(A, 'Start review');
  await expect.poll(async () => (await payoutRows(X.id))[0]!.status).toBe('UNDER_REVIEW');
  await A.reload();
  await prow(A, p1!.publicId).getByRole('button', { name: 'Approve' }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click(); await stepUpIfAsked(A, STAFF);
  await toast(A, /Separation of duties/);
  expect((await payoutRows(X.id))[0]!.status).toBe('UNDER_REVIEW');
  await B.goto(`/admin/payouts?publisherId=${X.id}`);
  await prow(B, p1!.publicId).getByRole('button', { name: 'Approve' }).click();
  await B.getByRole('dialog').getByLabel(/Invoice reference/).fill('INV-E2E-1');
  await B.getByRole('dialog').getByRole('button', { name: 'Approve', exact: true }).click(); await stepUpIfAsked(B, STAFF2);
  await expect.poll(async () => (await payoutRows(X.id))[0]!.status, { timeout: 20_000 }).toBe('APPROVED');
  // executor must differ from reviewer and approver: B (approver) is refused per item
  await B.reload();
  await prow(B, p1!.publicId).getByRole('checkbox').check();
  await B.getByRole('button', { name: /Execute batch/ }).click(); await confirmDialog(B, 'Execute', { stepUp: STAFF2 });
  await expect(B.getByText('Executor must differ from reviewer and approver')).toBeVisible({ timeout: 15_000 });
  await B.keyboard.press('Escape');
  expect((await payoutRows(X.id))[0]!.status).toBe('APPROVED');
  await C.goto(`/admin/payouts?publisherId=${X.id}`);
  await prow(C, p1!.publicId).getByRole('checkbox').check();
  await C.getByRole('button', { name: /Execute batch/ }).click(); await confirmDialog(C, 'Execute', { stepUp: STAFF3 });
  await expect(C.getByText('Accepted')).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await payoutRows(X.id))[0]!.status, { timeout: 20_000 }).toBe('PROCESSING');
  const ref = (await payoutRows(X.id))[0]!.transactions[0]!.providerRef!;
  expect(ref).toBeTruthy();

  // provider webhook: bad signature rejected; PAID applied once; replay is a duplicate
  const ev = { eventId: `pay-${Date.now()}`, providerRef: ref, status: 'PAID', amountMinor: 120000, utr: 'UTR123456789E2E' };
  expect((await paymentEvent(ev, 'simulator', 'wrong-secret-wrong-secret-wrong-secret-1')).status).toBe(401);
  expect((await paymentEvent(ev, 'simulator', undefined, -3600)).status).toBe(401);
  expect((await payoutRows(X.id))[0]!.status).toBe('PROCESSING');
  const ok = await paymentEvent(ev); expect([ok.status, ok.body.data.result]).toEqual([202, 'APPLIED']);
  const dup = await paymentEvent(ev); expect(dup.body.data.result).toBe('DUPLICATE');
  await expect.poll(async () => (await payoutRows(X.id))[0]!.status).toBe('PAID');
  await C.reload(); await expect(prow(C, p1!.publicId)).toContainText('Paid');
  await XPage.goto('/portal/payouts');
  const portalRow = XPage.getByRole('row').filter({ hasText: 'Paid' });
  await expect(portalRow).toContainText('₹1,200.00'); await expect(portalRow).toContainText('UTR123456789E2E'); await expect(portalRow).toContainText('INV-E2E-1');
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '0' });
  expect(sql("select count(*)::int as n from commissions where publisher_id=$1 and status='PAID'", [X.id])).toEqual([{ n: 2 }]);
});

test('6b. payout reject and cancel paths release the reserved money', async () => {
  expect(X && payoutX1, 'needs 6a').toBeTruthy();
  const a = await api(STAFF); const b = await api(STAFF2);
  // supported workflow: a maker-checker ledger adjustment gives X a fresh payable balance of Rs 1,000
  await a.stepUp();
  const prop = await a.post('/admin/commission-adjustments', { publisherId: X.id, amountMinor: 100000, bucket: 'PAYABLE', reason: 'E2E top-up for payout reject/cancel paths' });
  await b.stepUp(); await b.post(`/admin/approvals/${prop.approvalId}/approve`);
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '100000' });

  // request -> admin rejects with a note (step-up) -> funds released, affiliate sees Rejected
  const request = async () => {
    await XPage.goto('/portal/payouts');
    await XPage.getByRole('button', { name: 'Request payout' }).click();
    await XPage.getByRole('dialog').getByRole('checkbox').check();
    await XPage.getByRole('dialog').getByRole('button', { name: 'Request payout' }).click();
    await toast(XPage, 'Payout of ₹1,000.00 requested');
    return (await payoutRows(X.id)).find((p) => p.status === 'REQUESTED')!;
  };
  const p2 = await request();
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '0' });
  await A.goto(`/admin/payouts?publisherId=${X.id}`);
  await prow(A, p2.publicId).getByRole('button', { name: 'Reject' }).click();
  await A.getByRole('dialog').locator('textarea').fill('abc');
  await expect(A.getByRole('dialog').getByRole('button', { name: 'Reject', exact: true })).toBeDisabled();
  await confirmDialog(A, 'Reject', { reason: 'Beneficiary name mismatch with KYC', stepUp: STAFF });
  await expect.poll(async () => (await payoutRows(X.id)).find((p) => p.id === p2.id)!.status, { timeout: 20_000 }).toBe('REJECTED');
  expect((await payoutRows(X.id)).find((p) => p.id === p2.id)!.decisionNote).toBe('Beneficiary name mismatch with KYC');
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '100000' });
  await XPage.goto('/portal/payouts'); await expect(XPage.getByRole('row').filter({ hasText: 'Rejected' })).toContainText('₹1,000.00');
  await expect(XPage.getByText('₹1,000.00').first()).toBeVisible();

  // request -> affiliate cancels in the portal (only while REQUESTED)
  const p3 = await request();
  await XPage.getByRole('row').filter({ hasText: '₹1,000.00' }).filter({ hasText: 'Requested' }).getByRole('button', { name: 'Cancel' }).click();
  await XPage.getByRole('dialog').getByRole('button', { name: 'Cancel payout' }).click();
  await toast(XPage, 'Payout cancelled');
  await expect.poll(async () => (await payoutRows(X.id)).find((p) => p.id === p3.id)!.status).toBe('CANCELLED');
  expect(await balances(X.id)).toEqual({ pendingMinor: '0', payableMinor: '100000' });
  await expect(XPage.getByRole('row').filter({ hasText: 'Cancelled' })).toBeVisible();
  await A.goto(`/admin/payouts?publisherId=${X.id}`); await expect(prow(A, p3.publicId)).toContainText('Cancelled');

});

test('7. finance: liability tiles and reconciliation match the ledger', async () => {
  const a = await api(STAFF);
  const sum = (q: string) => (sql(q)[0] as { s: string }).s;
  const held = sum("select coalesce(sum(amount_minor),0)::text as s from commission_ledger where bucket='PENDING'");
  const payable = sum("select coalesce(sum(amount_minor),0)::text as s from commission_ledger where bucket='PAYABLE'");
  const paid = sum("select coalesce(sum(amount_minor),0)::text as s from payout_requests where status='PAID'");
  const est = sum("select coalesce(sum(amount_minor),0)::text as s from commissions where status in ('PENDING','UNDER_VALIDATION')");
  const liab = await a.get('/admin/finance/liability');
  expect(liab).toMatchObject({ confirmedHeldMinor: held, payableMinor: payable, paidMinor: paid, estimatedMinor: est, paidCount: 1 });
  expect(BigInt(payable)).toBe(100000n); // X's Rs 1,000 adjustment, released after the rejected and cancelled requests
  await B.goto('/admin/finance');
  const tile = (label: string) => B.locator('p', { hasText: new RegExp(`^${label}$`) }).first().locator('xpath=..');
  await expect(tile('Confirmed, held')).toContainText(formatPaise(held));
  await expect(tile('Payable')).toContainText(formatPaise(payable));
  await expect(tile('Paid')).toContainText(formatPaise(paid));
  await expect(tile('Paid')).toContainText('1 payout(s)');
  await expect(B.getByRole('table', { name: 'Commissions by status' })).toContainText('Paid');
  await B.getByRole('button', { name: 'Run reconciliation' }).click();
  const rec = await a.get('/admin/finance/reconciliation');
  await expect(B.getByText(/No issues found|issue\(s\) found/)).toBeVisible({ timeout: 30_000 });
  expect(rec.issues, JSON.stringify(rec.issues)).toEqual([]);
  await expect(B.getByText('No issues found')).toBeVisible();
});
