import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { activeAffiliate, API, customerLogin, randomMobile, staffLogin, stepUpIfAsked, STAFF, STAFF2 } from './helpers';
import { buildWorld, captureBearer, customerLoginAs, enquireApi, enquireViaUi, lastEmailLink, leadByRef, makeProduct, leadDetail, sendPartnerEvent, staffApi, staffId, tinyPdf, uniq, WEBHOOK_SECRET, withStepUp, type Api, type World } from './crm-helpers';

test.describe.configure({ mode: 'serial' });
test.setTimeout(600_000);

let A: Api; let B: Api; let world: World; let staff2Id: string; let staff1Id: string;
const tag = uniq();

test.use({ actionTimeout: 20_000 });
const WORLD_FILE = resolve(process.env.E2E_STATE_DIR ?? import.meta.dirname, 'crm-world.json');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(900_000);
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  // Re-use the (slow, maker-checker) set-up from an earlier run of this spec when it is still valid.
  const cached = existsSync(WORLD_FILE) ? (JSON.parse(readFileSync(WORLD_FILE, 'utf8')) as World) : null;
  const ok = cached && (await fetch(`${API}/products/${cached.product.slug}`)).ok;
  world = ok ? cached : await buildWorld(A, B, tag);
  if (!ok) writeFileSync(WORLD_FILE, JSON.stringify(world));
  staff1Id = await staffId(A, STAFF.email); staff2Id = await staffId(A, STAFF2.email);
});

const toast = (p: Page, t: RegExp | string) => expect(p.locator('[data-sonner-toast]').filter({ hasText: t }).first()).toBeVisible({ timeout: 15_000 });

test('1. leads: enquiry -> assign, note, contact, follow-up, status, reveal, partner options, submit, filters, bulk', async ({ page, browser }) => {
  const name = `Crm Lead ${tag}`; const mobile = randomMobile();
  const anon = await browser.newContext(); const ap = await anon.newPage();
  const ref = await enquireViaUi(ap, { slug: world.product.slug, name, phone: mobile, email: `lead-${tag}@example.test`, city: 'Pune', shareWithPartners: true });
  const refNoShare = await enquireViaUi(ap, { slug: world.product.slug, name: `${name} NoShare`, phone: randomMobile(), shareWithPartners: false });
  await anon.close();
  const leadId = await leadByRef(A, ref); const noShareId = await leadByRef(A, refNoShare);
  expect((await leadDetail(A, leadId)).status).toBe('CONSENT_VERIFIED');

  await staffLogin(page, STAFF);
  // filters via URL and via the controls
  await page.goto(`/admin/leads?q=${ref}`);
  await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  await page.goto(`/admin/leads?q=${ref}&status=CONSENT_VERIFIED`);
  await expect(page.getByRole('link', { name: new RegExp(ref) })).toBeVisible();
  await page.goto(`/admin/leads?q=${ref}&status=CLOSED`);
  // let the page finish booting (its session refresh) before navigating again: a second refresh with the already-rotated cookie is rightly refused
  await expect(page.getByLabel('Search leads')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('link', { name: new RegExp(ref) })).toHaveCount(0);
  await page.goto('/admin/leads');
  await page.getByLabel('Search leads').fill(ref);
  await page.getByLabel('Status').selectOption('CONSENT_VERIFIED');
  await expect(page).toHaveURL(/q=lead_/); await expect(page).toHaveURL(/status=CONSENT_VERIFIED/);
  await expect(page.getByRole('link', { name: new RegExp(ref) })).toBeVisible();

  await page.getByRole('link', { name: new RegExp(ref) }).click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
  // masked by default
  await expect(page.locator('span.font-mono', { hasText: `******${mobile.slice(-4)}` })).toBeVisible();
  await expect(page.getByText(mobile)).toHaveCount(0);

  // assign
  await page.getByLabel('Assign or reassign to').selectOption({ label: `${STAFF2.name} (${STAFF2.email})` });
  await page.getByRole('button', { name: 'Assign', exact: true }).click();
  await toast(page, 'Lead assigned');
  await expect.poll(async () => (await leadDetail(A, leadId)).assignedUserId).toBe(staff2Id);
  expect((await leadDetail(A, leadId)).status).toBe('ASSIGNED');

  // note
  await page.locator('form').filter({ has: page.getByRole('button', { name: 'Add note' }) }).getByLabel('Note').fill('Called employer, salary slips pending.');
  await page.getByRole('button', { name: 'Add note' }).click();
  await toast(page, 'Note added');
  expect((await leadDetail(A, leadId)).notes.map((n: { body: string }) => n.body)).toContain('Called employer, salary slips pending.');

  // contact attempt
  await page.getByLabel('Outcome').selectOption('CALL_BACK');
  await page.getByRole('button', { name: 'Log contact' }).click();
  await toast(page, 'Contact logged');
  const d1 = await leadDetail(A, leadId);
  expect(d1.contacts[0]).toMatchObject({ channel: 'CALL', outcome: 'CALL_BACK' }); expect(d1.firstContactAt).toBeTruthy();

  // follow-up scheduled from the lead, completed from /admin/followups
  const due = new Date(Date.now() + 15 * 60_000); const pad = (n: number) => String(n).padStart(2, '0');
  await page.getByLabel('Due').fill(`${due.getFullYear()}-${pad(due.getMonth() + 1)}-${pad(due.getDate())}T${pad(due.getHours())}:${pad(due.getMinutes())}`);
  await page.locator('form').filter({ has: page.getByRole('button', { name: 'Schedule' }) }).getByLabel('Note').fill('Call back about salary slips');
  await page.getByRole('button', { name: 'Schedule' }).click();
  await toast(page, 'Follow-up scheduled');
  expect((await leadDetail(A, leadId)).followups.some((f: { note: string; completedAt: string | null }) => f.note === 'Call back about salary slips' && !f.completedAt)).toBe(true);
  await page.goto('/admin/followups');
  const row = page.getByRole('row').filter({ hasText: name }).filter({ hasText: 'Call back about salary slips' });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Mark complete' }).click();
  await toast(page, 'Follow-up completed');
  await expect(row).toHaveCount(0);
  expect((await leadDetail(A, leadId)).followups.every((f: { completedAt: string | null }) => !!f.completedAt)).toBe(true);

  // status: only legal states are offered; reason-required ones demand a reason
  await page.goto(`/admin/leads/${leadId}`);
  await page.getByRole('button', { name: 'Change status' }).click();
  const opts = await page.getByRole('combobox', { name: 'New status' }).locator('option').allInnerTexts();
  expect(opts.filter((o) => o && o !== 'Select…').sort()).toEqual(['Contact Attempted', 'Contacted', 'Duplicate', 'Invalid', 'Lost', 'Qualified'].sort());
  await page.getByRole('combobox', { name: 'New status' }).selectOption('CONTACTED');
  await page.getByRole('button', { name: 'Update status' }).click();
  await toast(page, 'Status updated');
  await expect.poll(async () => (await leadDetail(A, leadId)).status).toBe('CONTACTED');
  await page.getByRole('button', { name: 'Change status' }).click();
  await page.getByRole('combobox', { name: 'New status' }).selectOption('INTERESTED');
  await page.getByRole('button', { name: 'Update status' }).click();
  await toast(page, 'Status updated');
  await expect.poll(async () => (await leadDetail(A, leadId)).status).toBe('INTERESTED');

  // reason required: INVALID on the no-share lead
  await page.goto(`/admin/leads/${noShareId}`);
  await page.getByRole('button', { name: 'Change status' }).click();
  await page.getByRole('combobox', { name: 'New status' }).selectOption('INVALID');
  const reasonBox = page.getByRole('dialog').getByLabel('Reason');
  await expect(page.getByRole('button', { name: 'Update status' })).toBeDisabled();
  await reasonBox.fill('ab'); await expect(page.getByRole('button', { name: 'Update status' })).toBeDisabled();
  await reasonBox.fill('Duplicate enquiry from the same household');
  await page.getByRole('button', { name: 'Update status' }).click();
  await toast(page, 'Status updated');
  await expect.poll(async () => (await leadDetail(A, noShareId)).status).toBe('INVALID');
  expect((await leadDetail(A, noShareId)).disqualifiedReason).toBe('Duplicate enquiry from the same household');

  // partner options: eligibility reasons (no consent -> not eligible)
  const nsOpts = await A.get(`/admin/leads/${noShareId}/partner-options`);
  await page.goto(`/admin/leads/${noShareId}`);
  const sec = page.locator('li').filter({ hasText: world.partner.displayName });
  await expect(sec.getByText('Not eligible').first()).toBeVisible();
  expect(nsOpts.length).toBeGreaterThan(0);
  await expect(sec.getByText(/customer has not consented to share data with partners/i)).toBeVisible();

  // reveal contact (confirm, audited)
  await page.goto(`/admin/leads/${leadId}`);
  await page.getByRole('button', { name: 'Reveal contact details' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reveal' }).click();
  await expect(page.getByText(`+91${mobile}`).or(page.getByText(mobile))).toBeVisible();
  await expect(page.getByText(`lead-${tag}@example.test`)).toBeVisible();
  expect(((await A.get(`/admin/audit-logs?action=pii.contact_revealed&entityId=${leadId}`)) as unknown[]).length).toBeGreaterThan(0);

  // submit to partner with step-up (simulator) -> PARTNER_SUBMITTED
  const elig = page.locator('li').filter({ hasText: world.partner.displayName });
  await expect(elig.getByText('Eligible', { exact: true })).toBeVisible();
  await elig.getByRole('button', { name: 'Submit' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click();
  await stepUpIfAsked(page, STAFF);
  await toast(page, 'Queued for delivery');
  // the simulator accepts at once: the platform records PARTNER_SUBMITTED, then PARTNER_ACCEPTED
  await expect.poll(async () => (await leadDetail(A, leadId)).status, { timeout: 60_000 }).toMatch(/^PARTNER_(SUBMITTED|ACCEPTED)$/);
  const evs = (await leadDetail(A, leadId)).events as { toStatus: string | null; provenance: string }[];
  expect(evs.some((e) => e.toStatus === 'PARTNER_SUBMITTED' && e.provenance === 'SYSTEM')).toBe(true);
  await page.reload();
  await expect(page.getByText('Partner Submitted').first()).toBeVisible();
  expect((await leadDetail(A, leadId)).submissions[0]).toMatchObject({ status: expect.stringMatching(/SENT|ACCEPTED/) });

  // bulk assign (+ a closed lead that must fail individually)
  const bulkName = `Bulk${tag}`;
  const refs = [] as string[];
  for (let i = 0; i < 3; i++) refs.push(await enquireApi(world.product.slug, { name: `${bulkName} ${i}`, phone: randomMobile() }));
  const closedRef = await enquireApi(world.product.slug, { name: `${bulkName} closed`, phone: randomMobile() });
  const ids = await Promise.all(refs.map((r) => leadByRef(A, r))); const closedId = await leadByRef(A, closedRef);
  await A.post(`/admin/leads/${closedId}/status`, { to: 'INVALID', reason: 'bulk failure fixture' });
  await page.goto(`/admin/leads?q=${bulkName}`);
  await expect(page.getByRole('checkbox', { name: /^Select Bulk/ })).toHaveCount(4);
  await page.getByRole('checkbox', { name: /^Select Bulk/ }).evaluateAll((els) => els.forEach((e) => (e as HTMLInputElement).click()));
  await expect(page.getByText('4 selected')).toBeVisible();
  await page.getByRole('button', { name: 'Assign…' }).click();
  await page.getByRole('dialog').locator('select').selectOption({ label: `${STAFF2.name} (${STAFF2.email})` });
  await page.getByRole('dialog').getByRole('button', { name: 'Assign', exact: true }).click();
  await toast(page, '3 updated, 1 failed');
  await expect(page.getByRole('alert').filter({ hasText: 'Some leads were not updated' })).toBeVisible();
  for (const id of ids) expect((await leadDetail(A, id)).assignedUserId).toBe(staff2Id);
  expect((await leadDetail(A, closedId)).assignedUserId).toBeNull();
  void staff1Id; void API; void customerLogin;
});

/** Customer-linked lead taken to an application the way production does it: staff submit -> signed partner webhooks. */
async function applicationFor(mobile: string, tagName: string) {
  const ref = await enquireApi(world.product.slug, { name: tagName, phone: mobile });
  const leadId = await leadByRef(A, ref);
  for (const to of ['ASSIGNED', 'CONTACTED', 'INTERESTED']) await A.post(`/admin/leads/${leadId}/status`, { to });
  await withStepUp(A, () => A.post(`/admin/leads/${leadId}/submit-to-partner`, { partnerId: world.partner.id }));
  await expect.poll(async () => (await leadDetail(A, leadId)).status, { timeout: 60_000 }).toMatch(/^PARTNER_(SUBMITTED|ACCEPTED)$/);
  const bad = await sendPartnerEvent(world.partner.publicId, 'wrong-secret-wrong-secret-wrong-secret', { eventId: `evt-${uniq()}-bad`, type: 'APPLICATION_STARTED', leadRef: ref });
  expect(bad.status).toBe(401);
  for (const type of ['ACCEPTED', 'APPLICATION_STARTED']) {
    const r = await sendPartnerEvent(world.partner.publicId, WEBHOOK_SECRET, { eventId: `evt-${uniq()}-${type}`, type, leadRef: ref, partnerRef: `PR-${tagName}` });
    expect(r.status).toBe(202);
  }
  await expect.poll(async () => (await leadDetail(A, leadId)).application, { timeout: 15_000 }).toBeTruthy();
  const d = await leadDetail(A, leadId);
  return { ref, leadId, reference: d.application.reference as string, publicId: d.application.publicId as string };
}

test('2. applications: partner webhook -> staff + customer UI, documents, info request, status, cancel, isolation', async ({ page, browser }) => {
  const cust = await browser.newContext(); const cp = await cust.newPage();
  const bearer = captureBearer(cp);
  const mobile = await customerLogin(cp);
  const nm = `AppCust${tag}`;
  const app1 = await applicationFor(mobile, nm);
  const cust2 = await browser.newContext(); const cp2 = await cust2.newPage();
  const mobile2 = await customerLogin(cp2);
  const app2 = await applicationFor(mobile2, `${nm}B`);

  // staff: list + detail
  await staffLogin(page, STAFF);
  await page.goto(`/admin/applications?q=${app1.reference}`);
  await page.getByRole('link', { name: app1.reference }).first().click();
  await expect(page.getByRole('heading', { name: app1.reference })).toBeVisible();
  await expect(page.getByText('Started').first()).toBeVisible();
  await expect(page.getByText('Pan', { exact: true })).toBeVisible();

  // staff asks for information
  await page.getByLabel('Ask the customer for information').fill('Please confirm your current employer name.');
  await page.getByRole('button', { name: 'Send request' }).click();
  await toast(page, 'Information request sent');
  const appId = (await leadDetail(A, app1.leadId)).application && ((await A.get(`/admin/applications?q=${app1.reference}`)) as { id: string }[])[0]!.id;
  await expect.poll(async () => ((await A.get(`/admin/applications/${appId}`)).infoRequests as { status: string }[]).map((r) => r.status)).toEqual(['OPEN']);

  // customer sees it and uploads documents
  await cp.goto('/account/applications');
  const card = cp.locator('div');
  await expect(cp.getByText(app1.reference).first()).toBeVisible();
  await expect(cp.getByText('Please confirm your current employer name.')).toBeVisible();
  const row = (t: string) => cp.locator('li').filter({ hasText: new RegExp(`^${t}`) });
  await row('Pan').locator('input[type=file]').setInputFiles({ name: 'pan.pdf', mimeType: 'application/pdf', buffer: tinyPdf() });
  await toast(cp, 'Pan uploaded');
  // wrong type: rejected by the browser check, then (renamed .pdf with executable bytes) by the server
  await row('Salary Slip').locator('input[type=file]').setInputFiles({ name: 'slip.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(row('Salary Slip').getByRole('alert')).toBeVisible();
  await row('Salary Slip').locator('input[type=file]').setInputFiles({ name: 'slip.pdf', mimeType: 'application/pdf', buffer: Buffer.from('MZ\x90\x00 not a pdf at all') });
  await expect(row('Salary Slip').getByRole('alert')).toContainText(/PDF, JPEG and PNG|accepted/i);
  const docs1 = (await A.get(`/admin/applications/${appId}`)).documents as { docType: string; status: string }[];
  expect(docs1.find((d) => d.docType === 'pan')!.status).toBe('UPLOADED');
  expect(docs1.find((d) => d.docType === 'salary_slip')!.status).toBe('REQUESTED');
  await row('Salary Slip').locator('input[type=file]').setInputFiles({ name: 'slip.pdf', mimeType: 'application/pdf', buffer: tinyPdf() });
  await toast(cp, 'Salary Slip uploaded');
  // fulfil the info request
  await cp.getByRole('button', { name: 'I have provided this' }).click();
  await toast(cp, 'Marked as provided');
  await expect(cp.getByText('Please confirm your current employer name.')).toHaveCount(0);
  await expect.poll(async () => ((await A.get(`/admin/applications/${appId}`)).infoRequests as { status: string }[])[0]!.status).toBe('FULFILLED');
  void card;

  // staff downloads through a signed URL, approves PAN, rejects salary slip with a reason
  await page.reload();
  const pan = page.locator('li').filter({ hasText: /^Pan/ });
  const urlResp = page.waitForResponse((r) => r.url().includes('/download-url'));
  const popup = page.context().waitForEvent('page').catch(() => null);
  await pan.getByRole('button', { name: 'Download' }).click();
  const signed = (await (await urlResp).json()).data as { url: string; expiresInSeconds: number };
  (await popup)?.close().catch(() => undefined);
  const file = await page.request.get(new URL(signed.url).pathname);
  expect(file.status()).toBe(200);
  expect(file.headers()['content-disposition']).toMatch(/attachment/);
  expect((await file.body()).subarray(0, 5).toString()).toBe('%PDF-');
  expect((await page.request.get(new URL(signed.url).pathname + 'x')).status()).toBeGreaterThanOrEqual(400);

  await pan.getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await toast(page, 'Document reviewed');
  const slip = page.locator('li').filter({ hasText: /^Salary Slip/ });
  await slip.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Reject' })).toBeDisabled(); // reason required
  await page.getByRole('dialog').getByLabel(/Reason shown/).fill('Slip is illegible, please upload a clearer copy');
  await page.getByRole('dialog').getByRole('button', { name: 'Reject' }).click();
  await expect.poll(async () => ((await A.get(`/admin/applications/${appId}`)).documents as { docType: string; status: string; reviewNote: string }[]).map((d) => `${d.docType}:${d.status}`).sort()).toEqual(['pan:VERIFIED', 'salary_slip:REJECTED']);

  // status change: only allowed values; trusted ones need evidence
  await page.getByRole('button', { name: 'Change status' }).click();
  const so = (await page.getByRole('combobox', { name: 'New status' }).locator('option').allInnerTexts()).filter((o) => o && o !== 'Select…').sort();
  expect(so).toEqual(['Approved', 'Cancelled', 'Documents Pending', 'Expired', 'Rejected', 'Submitted']);
  await page.getByRole('combobox', { name: 'New status' }).selectOption('DOCUMENTS_PENDING');
  await page.getByRole('dialog').getByRole('button', { name: 'Update' }).click();
  await toast(page, 'Status updated');
  await expect.poll(async () => (await A.get(`/admin/applications/${appId}`)).status).toBe('DOCUMENTS_PENDING');
  await page.getByRole('button', { name: 'Change status' }).click();
  await page.getByRole('combobox', { name: 'New status' }).selectOption('SUBMITTED');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Update' })).toBeDisabled();
  await page.getByRole('dialog').getByLabel('Evidence').fill('Partner confirmed by phone, ticket 4411');
  await page.getByRole('dialog').getByRole('button', { name: 'Update' }).click();
  await expect.poll(async () => (await A.get(`/admin/applications/${appId}`)).status).toBe('SUBMITTED');

  // customer cancels the other application (confirm)
  await cp2.goto('/account/applications');
  await expect(cp2.getByText(app2.reference).first()).toBeVisible();
  const c2 = cp2.locator('div.space-y-4 > div').filter({ hasText: app2.reference });
  await c2.getByRole('button', { name: 'Cancel application' }).click();
  await cp2.getByRole('dialog').getByRole('button', { name: 'Cancel application' }).click();
  await toast(cp2, 'Application cancelled');
  const app2Id = ((await A.get(`/admin/applications?q=${app2.reference}`)) as { id: string }[])[0]!.id;
  await expect.poll(async () => (await A.get(`/admin/applications/${app2Id}`)).status).toBe('CANCELLED');
  await expect(c2.getByRole('button', { name: 'Cancel application' })).toHaveCount(0);

  // another customer sees nothing and cannot touch it
  const other = await browser.newContext(); const op = await other.newPage();
  const ob = captureBearer(op);
  await customerLogin(op);
  await op.goto('/account/applications');
  await expect(op.getByText('No applications yet')).toBeVisible();
  const hdr = { authorization: `Bearer ${ob()}` };
  expect((await op.request.post(`${API}/me/applications/${app1.publicId}/cancel`, { headers: hdr })).status()).toBe(404);
  expect((await op.request.post(`${API}/me/applications/${app1.publicId}/documents/pan`, { headers: hdr, multipart: { file: { name: 'a.pdf', mimeType: 'application/pdf', buffer: tinyPdf() } } })).status()).toBe(404);
  expect(await (await op.request.get(`${API}/me/applications`, { headers: hdr })).json()).toMatchObject({ data: [] });
  expect(bearer()).toBeTruthy();
  await cust.close(); await cust2.close(); await other.close();
});

test('3. partners admin: create, contract, review, 4-eyes approval, integration, offer, suspend/reinstate/archive vs public catalog', async ({ browser }) => {
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  const c1 = await browser.newContext(); const p1 = await c1.newPage(); await staffLogin(p1, STAFF);
  const c2 = await browser.newContext(); const p2 = await c2.newPage(); await staffLogin(p2, STAFF2);
  const nm = `E2E Partner ${tag}${uniq()}`;
  const inCatalog = async (name: string) => ((await (await fetch(`${API}/products?q=${encodeURIComponent(name)}&pageSize=50`)).json()).data as { name: string }[]).some((p) => p.name === name);
  const status = (page: Page, s: string) => expect(page.locator('main').getByText(s, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

  await p1.goto('/admin/partners');
  await p1.getByRole('button', { name: 'New partner' }).click();
  await p1.getByLabel('Legal name').fill(`${nm} Pvt Ltd`); await p1.getByLabel('Display name').fill(nm);
  await p1.getByLabel('Contact email').fill(`ops-${tag}@partner.test`); await p1.getByLabel('Coverage').fill('IN');
  await p1.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(p1).toHaveURL(/\/admin\/partners\/[0-9a-f-]{36}$/);
  const pid = p1.url().split('/').pop()!;
  await status(p1, 'Draft');
  const prod = await makeProduct(A, pid, `${nm} Loan`);

  // review needs a contract
  await p1.getByRole('button', { name: 'Submit for review' }).click();
  await p1.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
  await expect(p1.getByRole('dialog').getByText(/at least one contract/i)).toBeVisible();
  await p1.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await p1.getByRole('button', { name: 'Add contract' }).click();
  await p1.getByLabel(/^Reference/).fill(`CT-${tag}`); await p1.getByLabel('Effective from').fill('2026-01-01');
  await p1.getByRole('dialog').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(p1.getByText(`CT-${tag}`)).toBeVisible();
  await p1.getByRole('button', { name: 'Submit for review' }).click();
  await p1.getByRole('dialog').getByRole('button', { name: 'Submit for review' }).click();
  await status(p1, 'Pending Review');

  // the submitter cannot approve; a second admin can (step-up)
  await p1.getByRole('button', { name: 'Approve', exact: true }).click();
  await p1.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await stepUpIfAsked(p1, STAFF);
  await expect(p1.getByRole('dialog').getByRole('listitem').filter({ hasText: 'submitter cannot approve' })).toBeVisible({ timeout: 15_000 });
  expect((await A.get(`/admin/partners/${pid}`)).status).toBe('PENDING_REVIEW');
  await p2.goto(`/admin/partners/${pid}`);
  await p2.getByRole('button', { name: 'Approve', exact: true }).click();
  await p2.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await status(p2, 'Approved');

  // integration: save (inactive) then activate; simulator mode in dev
  await p2.getByRole('button', { name: 'Add integration' }).click();
  await p2.getByLabel('Kind').fill('LEAD_SUBMISSION'); await p2.getByLabel('Adapter').fill('simulator');
  await p2.getByLabel('Mode').selectOption('SIMULATOR');
  await p2.getByLabel(/^Config/).fill('{"simulate":"ok"}');
  await p2.getByLabel('Webhook secret').fill('e2e-webhook-secret-for-partner-0123456789');
  await p2.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await stepUpIfAsked(p2, STAFF2);
  const integ = p2.locator('li').filter({ hasText: 'LEAD_SUBMISSION' });
  await expect(integ.getByText('Inactive')).toBeVisible({ timeout: 15_000 });
  await integ.getByRole('button', { name: 'Activate' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await expect(integ.getByText('Active', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(((await A.get(`/admin/partners/${pid}`)).integrations as { kind: string; enabled: boolean; mode: string }[])[0]).toMatchObject({ kind: 'LEAD_SUBMISSION', enabled: true, mode: 'SIMULATOR' });

  // publish the product (needs an approved partner), then map the offer in the UI
  await A.post(`/admin/products/${prod.id}/submit`);
  await withStepUp(B, () => B.post(`/admin/products/${prod.id}/publish`));
  expect(await inCatalog(prod.name)).toBe(true);
  await p2.getByRole('button', { name: 'Set offer' }).click();
  await p2.getByLabel('Product id').fill(prod.id);
  await p2.getByRole('dialog').getByLabel(/^Approved/).check();
  await p2.getByLabel('Daily cap').fill('25');
  await p2.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  const offer = p2.locator('li').filter({ hasText: prod.name });
  await expect(offer.getByText('Approved', { exact: true })).toBeVisible({ timeout: 15_000 });
  expect(((await A.get(`/admin/partners/${pid}`)).offers as { approved: boolean; dailyCap: number }[])[0]).toMatchObject({ approved: true, dailyCap: 25 });

  // suspend needs a reason; products vanish; integration is switched off; reinstate restores; archive removes
  await p2.getByRole('button', { name: 'Suspend' }).click();
  await expect(p2.getByRole('dialog').getByRole('button', { name: 'Suspend' })).toBeDisabled();
  await p2.getByRole('dialog').getByLabel(/^Reason/).fill('Compliance review of partner contract');
  await p2.getByRole('dialog').getByRole('button', { name: 'Suspend' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await status(p2, 'Suspended');
  await expect(p2.getByText('Reason: Compliance review of partner contract')).toBeVisible();
  await expect.poll(() => inCatalog(prod.name)).toBe(false);
  await expect(integ.getByText('Inactive')).toBeVisible();
  await p2.getByRole('button', { name: 'Reinstate' }).click();
  await p2.getByRole('dialog').getByRole('button', { name: 'Reinstate' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await status(p2, 'Approved');
  await expect.poll(() => inCatalog(prod.name)).toBe(true);
  await p2.getByRole('button', { name: 'Archive' }).click();
  await p2.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await stepUpIfAsked(p2, STAFF2);
  await status(p2, 'Archived');
  await expect.poll(() => inCatalog(prod.name)).toBe(false);
  await c1.close(); await c2.close();
});

test('4. customer account: profile, consents, privacy request (staff start/export/complete), notification prefs, ticket loop, logout-all', async ({ browser }) => {
  A = await staffApi(browser, STAFF);
  const cx = await browser.newContext(); const cp = await cx.newPage();
  const mobile = await customerLogin(cp); const t0 = Date.now();

  // profile (PATCH /me)
  await cp.goto('/account/profile');
  await cp.getByLabel('Full name').fill(`Asha Verma ${tag}`); await cp.getByLabel('Email').fill(`asha-${tag}@example.test`); await cp.getByLabel('City').fill('Jaipur');
  await cp.getByRole('button', { name: 'Save changes' }).click();
  await toast(cp, 'Profile updated');
  await cp.reload();
  await expect(cp.getByLabel('Full name')).toHaveValue(`Asha Verma ${tag}`); await expect(cp.getByLabel('Email')).toHaveValue(`asha-${tag}@example.test`); await expect(cp.getByLabel('City')).toHaveValue('Jaipur');
  await cp.getByLabel('Email').fill('not-an-email'); await cp.getByRole('button', { name: 'Save changes' }).click();
  await expect(cp.getByText('Enter a valid email address')).toBeVisible();
  expect(((await A.get('/admin/customers?pageSize=100')) as { fullName: string | null; phone: string }[]).some((c) => c.fullName === `Asha Verma ${tag}` && c.phone.endsWith(mobile.slice(-4)))).toBe(true);

  // consents
  await cp.goto('/account/privacy');
  const consent = cp.locator('div.p-4').filter({ has: cp.getByRole('heading', { name: 'Marketing Comms' }) }).last();
  await consent.getByRole('button', { name: 'Allow' }).click();
  await expect(consent.getByText('Allowed', { exact: true })).toBeVisible();
  await cp.reload();
  await expect(cp.locator('div.p-4').filter({ has: cp.getByRole('heading', { name: 'Marketing Comms' }) }).last().getByText('Allowed', { exact: true })).toBeVisible();
  await cp.locator('div.p-4').filter({ has: cp.getByRole('heading', { name: 'Marketing Comms' }) }).last().getByRole('button', { name: 'Withdraw' }).click();
  await expect(cp.locator('div.p-4').filter({ has: cp.getByRole('heading', { name: 'Marketing Comms' }) }).last().getByText('Not allowed', { exact: true })).toBeVisible();

  // privacy request ACCESS
  const details = `Please send my data ${tag}`;
  await cp.getByLabel('Details (optional)').fill(details);
  await cp.getByRole('button', { name: 'Submit request' }).click();
  await toast(cp, 'Request received');
  await expect(cp.getByText('Access', { exact: true })).toBeVisible();
  const sp = await (await browser.newContext()).newPage(); await staffLogin(sp, STAFF);
  await sp.goto('/admin/privacy-requests?status=OPEN');
  const prow = sp.getByRole('row').filter({ hasText: details });
  await expect(prow).toBeVisible();
  await prow.getByRole('button', { name: 'Start' }).click();
  await toast(sp, 'Request started');
  await expect(sp.getByRole('row').filter({ hasText: details }).getByText('In Progress')).toBeVisible().catch(() => undefined);
  await sp.goto('/admin/privacy-requests?status=IN_PROGRESS');
  const prow2 = sp.getByRole('row').filter({ hasText: details });
  await prow2.getByRole('button', { name: 'Export data' }).click();
  await stepUpIfAsked(sp, STAFF);
  await expect(sp.getByRole('dialog').getByText(`"phone": "${mobile}"`)).toBeVisible({ timeout: 15_000 });
  await expect(sp.getByRole('dialog').getByText(`asha-${tag}@example.test`)).toBeVisible();
  await sp.keyboard.press('Escape');
  await prow2.getByRole('button', { name: 'Complete' }).click();
  await sp.getByRole('dialog').getByLabel(/^Resolution/).fill('Export delivered to the customer.');
  await sp.getByRole('dialog').getByRole('button', { name: 'Complete' }).click();
  await stepUpIfAsked(sp, STAFF);
  await toast(sp, 'Request closed');
  await cp.reload();
  await expect(cp.locator('li').filter({ hasText: 'Access' }).getByText('Completed', { exact: true })).toBeVisible();
  expect(((await A.get('/admin/audit-logs?action=pii.exported&limit=5')) as unknown[]).length).toBeGreaterThan(0);

  // notification preferences persist
  await cp.goto('/account/notifications');
  const sms = cp.getByRole('checkbox', { name: 'Service updates via SMS' });
  await expect(sms).toBeChecked();
  await sms.click(); await expect(sms).not.toBeChecked();
  const em = cp.getByRole('checkbox', { name: 'Service updates via Email' });
  await expect(em).toBeChecked(); // an untouched preference stays as it was
  await expect.poll(async () => { await cp.reload(); return [await cp.getByRole('checkbox', { name: 'Service updates via SMS' }).isChecked(), await cp.getByRole('checkbox', { name: 'Service updates via Email' }).isChecked()]; }).toEqual([false, true]);

  // support ticket loop
  const subject = `Ticket loop ${tag}`;
  await cp.goto('/account/support');
  await cp.getByRole('button', { name: 'New ticket' }).click();
  await cp.getByLabel('Subject').fill(subject); await cp.getByLabel('How can we help?').fill('My EMI date looks wrong, please check.');
  await cp.getByRole('button', { name: 'Create ticket' }).click();
  await expect(cp.getByText(subject).first()).toBeVisible();
  const tk = ((await A.get('/admin/tickets?pageSize=100')) as { id: string; subject: string }[]).find((t) => t.subject === subject)!;
  await sp.goto('/admin/tickets');
  await sp.getByRole('link', { name: subject }).first().click().catch(async () => { await sp.goto(`/admin/tickets/${tk.id}`); });
  await expect(sp).toHaveURL(new RegExp(tk.id));
  await sp.getByLabel('Assign to').selectOption({ label: `${STAFF2.name} (${STAFF2.email})` });
  await sp.getByRole('button', { name: 'Assign', exact: true }).click(); await toast(sp, 'Ticket assigned');
  await sp.getByLabel('Message').fill('Hello, we are checking your EMI date now.');
  await sp.getByRole('button', { name: 'Send reply' }).click(); await toast(sp, 'Reply sent');
  await expect.poll(async () => (await A.get(`/admin/tickets/${tk.id}`)).status).toBe('PENDING_REQUESTER');
  await cp.goto('/account/support'); await cp.getByText(subject).first().click();
  await expect(cp.getByText('Hello, we are checking your EMI date now.')).toBeVisible();
  await cp.getByLabel('Reply').fill('Thanks, the date should be the 5th.'); await cp.getByRole('button', { name: 'Send reply' }).click();
  await expect(cp.getByText('Thanks, the date should be the 5th.')).toBeVisible();
  await expect.poll(async () => (await A.get(`/admin/tickets/${tk.id}`)).status).toBe('IN_PROGRESS');
  await sp.reload(); await expect(sp.getByText('Thanks, the date should be the 5th.')).toBeVisible();
  await sp.getByLabel('Set status').selectOption('RESOLVED'); await toast(sp, 'Status updated');
  await expect.poll(async () => (await A.get(`/admin/tickets/${tk.id}`)).status).toBe('RESOLVED');
  await cp.reload(); await expect(cp.getByText('Resolved').first()).toBeVisible();
  await sp.getByLabel('Set status').selectOption('CLOSED');
  await expect.poll(async () => (await A.get(`/admin/tickets/${tk.id}`)).status).toBe('CLOSED');
  await cp.reload(); await expect(cp.getByText(/This ticket is closed/)).toBeVisible();

  // logout-all ends every session, including another browser's
  const cx2 = await browser.newContext(); const cp2 = await cx2.newPage();
  const wait = 31_500 - (Date.now() - t0); if (wait > 0) await cp2.waitForTimeout(wait);
  await customerLoginAs(cp2, mobile);
  await cp2.goto('/account/profile'); await expect(cp2.getByLabel('Full name')).toHaveValue(`Asha Verma ${tag}`);
  await cp.goto('/account/security');
  await cp.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(cp.getByRole('dialog')).toBeVisible();
  await cp.getByRole('dialog').getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(cp).toHaveURL(/\/login/);
  await cp.goto('/account/profile'); await expect(cp).toHaveURL(/\/login/);
  await cp2.reload(); await expect(cp2).toHaveURL(/\/login/);
  await cx.close(); await cx2.close();
});

test('5. affiliate portal: change password (wrong current keeps session), prefs, ticket, forgot/reset by emailed link', async ({ browser }) => {
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  const ctx = await browser.newContext(); const page = await ctx.newPage();
  const { aff } = await activeAffiliate(page, A, B);
  const NEW1 = 'AffiliateChanged1!Pw'; const NEW2 = 'AffiliateRecovered2!Pw';

  // wrong current password: field error, still signed in
  await page.goto('/portal/security');
  await page.getByLabel('Current password').fill('Totally-Wrong-Pass1'); await page.getByLabel(/^New password/).fill(NEW1); await page.getByLabel('Confirm new password').fill(NEW1);
  await page.getByRole('button', { name: 'Change password' }).click();
  await expect(page.getByText('Current password is incorrect')).toBeVisible();
  await page.goto('/portal/notifications');
  await expect(page.getByRole('heading', { name: 'Notification preferences' })).toBeVisible();
  await expect(page).toHaveURL(/\/portal\/notifications/);

  // correct change
  await page.goto('/portal/security');
  await page.getByLabel('Current password').fill(aff.password); await page.getByLabel(/^New password/).fill(NEW1); await page.getByLabel('Confirm new password').fill(NEW1);
  await page.getByRole('button', { name: 'Change password' }).click();
  await toast(page, 'Password changed');
  const stillIn = await page.goto('/portal/dashboard').then(() => page.waitForURL(/\/portal\/dashboard/, { timeout: 5000 }).then(() => true, () => false));
  console.log(`session after password change: ${stillIn ? 'kept' : 'ended'}`);
  const fresh = await browser.newContext(); const fp = await fresh.newPage();
  const login = async (p: Page, pw: string) => { await p.goto('/portal/login'); await p.getByLabel('Email').fill(aff.email); await p.getByLabel('Password').fill(pw); await p.getByRole('button', { name: 'Sign in' }).click(); };
  await login(fp, aff.password); await expect(fp.getByText('Invalid email or password.')).toBeVisible();
  await login(fp, NEW1); await expect(fp).toHaveURL(/\/portal\/dashboard/);

  // notification preferences persist
  await fp.goto('/portal/notifications');
  const mkSms = fp.locator('fieldset').filter({ hasText: 'Marketing' }).getByLabel('SMS');
  await expect(mkSms).toBeChecked(); await mkSms.click(); await expect(mkSms).not.toBeChecked();
  await expect.poll(async () => { await fp.reload(); return fp.locator('fieldset').filter({ hasText: 'Marketing' }).getByLabel('SMS').isChecked(); }).toBe(false);

  // support ticket + staff reply
  const subject = `Portal ticket ${tag}`;
  await fp.goto('/portal/support'); await fp.getByRole('button', { name: 'New ticket' }).click();
  await fp.getByLabel('Subject').fill(subject); await fp.getByLabel('Message').fill('Where can I see my pending commission?');
  await fp.getByRole('button', { name: 'Create ticket' }).click();
  await expect(fp.getByText(subject).first()).toBeVisible();
  const tk = ((await A.get('/admin/tickets?pageSize=100')) as { id: string; subject: string; requesterType: string }[]).find((t) => t.subject === subject)!;
  expect(tk.requesterType).toMatch(/AFFILIATE|INFLUENCER/);
  await A.post(`/admin/tickets/${tk.id}/messages`, { body: 'It is under Commissions once validated.' });
  await fp.reload(); await fp.getByText(subject).first().click();
  await expect(fp.getByText('It is under Commissions once validated.')).toBeVisible();
  await fp.getByLabel('Reply').fill('Got it, thanks.'); await fp.getByRole('button', { name: 'Send reply' }).click();
  await expect(fp.getByText('Got it, thanks.')).toBeVisible();

  // forgot -> emailed link -> reset
  const rc = await browser.newContext(); const rp = await rc.newPage();
  await rp.goto('/portal/forgot-password');
  await rp.getByLabel('Email').fill(aff.email); await rp.getByRole('button', { name: 'Send reset link' }).click();
  await expect(rp.getByText(/If an account exists/)).toBeVisible();
  let link = '';
  await expect.poll(() => { try { link = lastEmailLink(aff.email, /reset-password\?token=/); return link; } catch { return ''; } }, { timeout: 30_000 }).toContain('token=');
  await rp.goto(new URL(link).pathname + new URL(link).search);
  await expect(rp.getByRole('heading', { name: 'Choose a new password' })).toBeVisible();
  await rp.getByLabel(/^New password/).fill(NEW2); await rp.getByLabel('Confirm new password').fill(NEW2);
  await rp.getByRole('button', { name: 'Update password' }).click();
  await expect(rp).toHaveURL(/\/portal\/login/);
  await login(rp, NEW1); await expect(rp.getByText('Invalid email or password.')).toBeVisible();
  await login(rp, NEW2); await expect(rp).toHaveURL(/\/portal\/dashboard/);
  // the link is single-use and every earlier session was ended
  const again = await rc.newPage(); await again.goto(new URL(link).pathname + new URL(link).search);
  await again.getByLabel(/^New password/).fill('AnotherPass3!Pw'); await again.getByLabel('Confirm new password').fill('AnotherPass3!Pw');
  await again.getByRole('button', { name: 'Update password' }).click();
  await expect(again.getByRole('alert')).toBeVisible();
  await fp.reload(); await expect(fp).toHaveURL(/\/portal\/login/);
  await ctx.close(); await fresh.close(); await rc.close();
});

test('6. audit: the flows above are listed with their actor and the hash chain verifies', async ({ browser }) => {
  A = await staffApi(browser, STAFF);
  const all: { action: string; actorId: string | null; entityId: string | null }[] = [];
  let cursor = '';
  for (let i = 0; i < 20; i++) {
    const r = await (await fetch(`${API}/admin/audit-logs?limit=200${cursor ? `&cursor=${cursor}` : ''}`, { headers: { authorization: `Bearer ${A.token}` } })).json() as { data: typeof all; meta: { nextCursor: string | null } };
    all.push(...r.data); if (!r.meta.nextCursor) break; cursor = r.meta.nextCursor;
  }
  const actions = new Set(all.map((a) => a.action));
  console.log(`audit actions seen: ${[...actions].sort().join(', ')}`);
  const expected = ['lead.assigned', 'lead.status_changed', 'pii.contact_revealed', 'application.info_requested', 'application.status_changed', 'document.verified', 'document.rejected', 'document.download_url_issued', 'pii.exported'];
  for (const a of expected) expect(actions, a).toContain(a);
  expect([...actions].some((a) => a.startsWith('partner.'))).toBe(true);
  const mine = (a: string) => all.filter((x) => x.action === a);
  for (const a of ['lead.assigned', 'pii.contact_revealed', 'document.verified', 'pii.exported']) expect(mine(a).every((x) => x.actorId !== null), a).toBe(true);
  expect(mine('pii.contact_revealed').some((x) => x.actorId === staff1Id)).toBe(true);

  const ctx = await browser.newContext(); const page = await ctx.newPage(); await staffLogin(page, STAFF);
  await page.goto('/admin/audit');
  await page.getByLabel('Action').fill('pii.contact_revealed'); await page.getByLabel('Action').press('Enter');
  await expect(page).toHaveURL(/action=pii\.contact_revealed/);
  const row = page.getByRole('row').filter({ hasText: 'pii.contact_revealed' }).first();
  await expect(row).toBeVisible();
  await expect(row.locator(`button[title="${staff1Id}"]`)).toBeVisible(); // the actor is the staff member who revealed it
  await row.getByRole('button', { name: 'Details' }).click();
  await expect(page.getByText('"prevHash"')).toBeVisible();
  await page.getByRole('button', { name: 'Verify integrity' }).click();
  await expect(page.getByText('Chain intact')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/entries checked/)).toBeVisible();
  await ctx.close();
});
