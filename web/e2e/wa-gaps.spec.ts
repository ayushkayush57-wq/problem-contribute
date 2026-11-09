import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { randomMobile, STAFF, staffLogin, stepUpIfAsked, totp } from './helpers';
import { buildWorld, customerLoginAs, enquireApi, lastEmailLink, leadByRef, leadDetail, sendPartnerEvent, staffApi, uniq, withStepUp, WEBHOOK_SECRET, type Api, type World } from './crm-helpers';
import { STAFF2 } from './helpers';

/**
 * Wave 2 agent A: customer document download/delete, complaint tracker (+ public transparency page),
 * review helpful votes, and partner replies that go through moderation.
 */
test.setTimeout(300_000);
test.describe.configure({ mode: 'serial' });

const rq = createRequire(resolve(import.meta.dirname, '../../package.json'));
async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const { Client } = rq('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string, p: unknown[]): Promise<{ rows: T[] }>; end(): Promise<void> } };
  const c = new Client({ connectionString: (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '') });
  await c.connect();
  try { return (await c.query(q, params)).rows; } finally { await c.end(); }
}
async function noSeriousA11y(page: Page, label: string) {
  await expect(page.locator('html')).toHaveAttribute('lang', /.+/);
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
  const r = await new AxeBuilder({ page }).exclude('[data-sonner-toaster]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${label} ${v.id}: ${v.help} e.g. ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
}
async function noHorizontalOverflow(page: Page) {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.reload(); // measure a real 320px load, like a phone would get
  await page.waitForLoadState('networkidle');
  await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 }); // a toast sliding in from the edge is transient, not page overflow
  // the toast layer is an overlay, not page content: measure the page itself
  await page.evaluate(() => document.querySelector('[data-sonner-toaster]')?.remove());
  const leaks = await page.evaluate(() => { const cw = document.documentElement.clientWidth; const out: string[] = []; document.querySelectorAll('body *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width === 0 || r.right <= cw + 1) return; let a: Element | null = e.parentElement; while (a && a !== document.body) { const o = getComputedStyle(a).overflowX; if (o !== 'visible') return; a = a.parentElement; } if (out.length < 6) out.push(`${e.tagName}.${(e.getAttribute('class') ?? '').slice(0, 60)} r=${Math.round(r.right)} pos=${getComputedStyle(e).position}`); }); return out; });
  expect(leaks).toEqual([]);
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
  expect(m.sw, `page scrollWidth ${m.sw} vs viewport ${m.cw}`).toBeLessThanOrEqual(m.cw + 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);

  await page.setViewportSize({ width: 1280, height: 800 });
}

let A: Api; let B: Api; let world: World;
const tag = uniq();
const PASSWORD = 'PartnerPortal1!Pw';
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

test.beforeAll(async ({ browser }) => {
  test.setTimeout(900_000); // maker-checker world set-up is slow
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  world = await buildWorld(A, B, `wa${tag}`);
});

for (const path of ['/complaints', '/complaints/new', '/complaints/track', '/complaints/transparency']) {
  test(`public ${path}: no serious a11y violations and no overflow at 320px`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await noSeriousA11y(page, path);
    await noHorizontalOverflow(page);
  });
}

test('complaints: public filing needs consent, tracking needs reference and phone, staff work it in the admin queue', async ({ page, browser }) => {
  const mobile = randomMobile();
  await page.goto('/complaints/new');
  await page.getByLabel(/What is it about/).selectOption('CHARGES');
  await page.getByLabel('Subject').fill('Unexplained processing fee');
  await page.getByLabel('What happened?').fill(`E2E ${tag}: I was charged a processing fee that nobody explained before I applied.`);
  await page.getByLabel('Mobile number').fill(mobile);
  await expect(page.getByRole('button', { name: 'Submit complaint' })).toBeDisabled(); // consent missing
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Submit complaint' }).click();
  await expect(page.getByText('We have received your complaint')).toBeVisible();
  const ref = (await page.locator('strong.font-mono').innerText()).trim();
  expect(ref).toMatch(/^cmp_[a-z0-9]{12}$/);

  // wrong phone: nothing is revealed
  await page.goto('/complaints/track');
  await page.getByLabel('Reference number').fill(ref);
  await page.getByLabel(/Mobile number used/).fill(randomMobile());
  await page.getByRole('button', { name: 'Show status' }).click();
  await expect(page.getByText(/could not find a complaint/)).toBeVisible();
  await page.getByLabel(/Mobile number used/).fill(mobile);
  await page.getByRole('button', { name: 'Show status' }).click();
  await expect(page.getByText('Unexplained processing fee')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Complaint history' }).getByText('Complaint received')).toBeVisible();
  await noSeriousA11y(page, 'track result');

  // staff queue
  const staffPage = await (await browser.newContext()).newPage();
  await staffLogin(staffPage);
  await staffPage.goto('/admin/complaints');
  await expect(staffPage.getByRole('heading', { name: 'Complaints' })).toBeVisible();
  await noSeriousA11y(staffPage, '/admin/complaints');
  await staffPage.getByRole('button', { name: new RegExp(`Open complaint ${ref}`) }).click();
  const dlg = staffPage.getByRole('dialog');
  await expect(dlg.getByText(/processing fee that nobody explained/)).toBeVisible();
  await dlg.getByRole('button', { name: 'Assign to me' }).click();
  await dlg.getByLabel('Move to').selectOption('ACKNOWLEDGED');
  await dlg.getByRole('button', { name: 'Update status' }).click();
  await stepUpIfAsked(staffPage);
  await expect(dlg.getByText('Acknowledged').first()).toBeVisible();
  await dlg.getByLabel('Move to').selectOption('RESOLVED');
  await dlg.getByLabel(/Resolution text/).fill('We checked the sanction letter and refunded the fee.');
  await dlg.getByRole('button', { name: 'Update status' }).click();
  await expect(dlg.getByText('We checked the sanction letter and refunded the fee.').first()).toBeVisible();

  await page.goto('/complaints/track');
  await page.getByLabel('Reference number').fill(ref);
  await page.getByLabel(/Mobile number used/).fill(mobile);
  await page.getByRole('button', { name: 'Show status' }).click();
  await expect(page.getByText('We checked the sanction letter and refunded the fee.', { exact: true })).toBeVisible();
  await expect(page.getByText('Complaint resolved').first()).toBeVisible();
});

test('complaints: signed-in customer files from the form, follows the timeline, messages, and is not shown others\' complaints', async ({ page }) => {
  const mobile = randomMobile();
  await customerLoginAs(page, mobile);
  await page.goto('/complaints/new');
  await expect(page.getByLabel('Mobile number')).toHaveCount(0); // signed in: no phone or consent needed
  await page.getByLabel(/What is it about/).selectOption('DELAY');
  await page.getByLabel('Subject').fill('Disbursal is late');
  await page.getByLabel('What happened?').fill(`E2E ${tag}: my loan was approved two weeks ago but nothing has been disbursed.`);
  await page.getByRole('button', { name: 'Submit complaint' }).click();
  await page.getByRole('link', { name: 'Follow your complaint' }).click();
  await expect(page).toHaveURL(/\/account\/complaints\/cmp_/);
  await expect(page.getByRole('heading', { level: 1, name: 'Disbursal is late' })).toBeVisible();
  await page.getByLabel('Add a message').fill('Adding my application number: it is in the loan email.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('list', { name: 'Complaint history' }).getByText('You added a message')).toBeVisible();
  await noSeriousA11y(page, 'account complaint detail');
  await noHorizontalOverflow(page);
  await page.goto('/account/complaints');
  await expect(page.getByText('Disbursal is late')).toBeVisible();
  await noSeriousA11y(page, '/account/complaints');
  await page.goto('/account/complaints/cmp_doesnotexist');
  await expect(page.getByText('Complaint not found')).toBeVisible();
});

test('documents: download via signed link, delete an unverified file, verified file cannot be deleted', async ({ page }) => {
  const mobile = randomMobile();
  await customerLoginAs(page, mobile);
  const ref = await enquireApi(world.product.slug, { name: `Docs ${tag}`, phone: mobile });
  const leadId = await leadByRef(A, ref);
  for (const to of ['ASSIGNED', 'CONTACTED', 'INTERESTED']) await A.post(`/admin/leads/${leadId}/status`, { to });
  await withStepUp(A, () => A.post(`/admin/leads/${leadId}/submit-to-partner`, { partnerId: world.partner.id }));
  await expect.poll(async () => (await leadDetail(A, leadId)).status, { timeout: 60_000 }).toMatch(/^PARTNER_(SUBMITTED|ACCEPTED)$/);
  for (const type of ['ACCEPTED', 'APPLICATION_STARTED']) {
    expect((await sendPartnerEvent(world.partner.publicId, WEBHOOK_SECRET, { eventId: `evt-${uniq()}-${type}`, type, leadRef: ref, partnerRef: `PR-${tag}` })).status).toBe(202);
  }
  await expect.poll(async () => (await leadDetail(A, leadId)).application, { timeout: 15_000 }).toBeTruthy();
  const d = await leadDetail(A, leadId);
  const appUuid = d.application.id as string;
  const appPublic = d.application.publicId as string;
  for (const t of ['pan', 'salary_slip']) await sql(`INSERT INTO application_documents (id, application_id, doc_type, status, updated_at) VALUES (gen_random_uuid(), $1, $2, 'REQUESTED', now())`, [appUuid, t]);

  await page.goto(`/account/applications/${appPublic}`);
  await expect(page.getByRole('heading', { name: 'Your uploaded files' })).toBeVisible();
  await expect(page.getByText('You have not uploaded any files')).toBeVisible();
  for (const label of ['Upload Pan', 'Upload Salary Slip']) {
    const row = page.locator('li', { has: page.getByRole('button', { name: label }) });
    await row.locator('input[type=file]').setInputFiles({ name: 'doc.pdf', mimeType: 'application/pdf', buffer: PDF });
    await expect(page.getByRole('button', { name: label.replace('Upload', 'Replace') })).toBeVisible();
  }
  const files = page.getByRole('region', { name: 'Your uploaded files' }).or(page.locator('[aria-labelledby="my-files-h"]'));
  await expect(files.getByText('doc.pdf').first()).toBeVisible();
  await noSeriousA11y(page, 'application detail with files');
  await noHorizontalOverflow(page);

  // download: opens the signed, short-lived link
  const popup = page.waitForEvent('popup');
  await files.getByRole('button', { name: /Download Pan/ }).click();
  const p = await popup;
  await p.waitForLoadState();
  expect(p.url()).toContain('/api/v1/files/');
  await p.close();

  // a verified document can be downloaded but not deleted
  await sql(`UPDATE application_documents SET status = 'VERIFIED' WHERE application_id = $1 AND doc_type = 'salary_slip'`, [appUuid]);
  await page.reload();
  await expect(files.getByText(/Verified documents cannot be deleted/)).toBeVisible();
  await expect(files.getByRole('button', { name: /Delete Salary Slip/ })).toHaveCount(0);

  // an unverified one can be deleted after confirming
  await files.getByRole('button', { name: /Delete Pan/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete file' }).click();
  await expect(page.getByText('File deleted')).toBeVisible();
  await expect(files.getByRole('button', { name: /Download Pan/ })).toHaveCount(0);
  expect((await sql<{ status: string; storage_key: string | null }>(`SELECT status, storage_key FROM application_documents WHERE application_id = $1 AND doc_type = 'pan'`, [appUuid]))[0]).toMatchObject({ status: 'REQUESTED', storage_key: null });
});

test('helpful votes and partner replies: counts, toggle, moderation before the reply is public, labelled with the lender', async ({ browser, page }) => {
  // reviewer (author) and voter are two real customers; the review is inserted as already-approved (moderation is covered elsewhere)
  const author = randomMobile();
  const authorCtx = await browser.newContext(); const authorPage = await authorCtx.newPage();
  await customerLoginAs(authorPage, author);
  const [cust] = await sql<{ id: string }>(`SELECT c.id FROM customers c ORDER BY c.created_at DESC LIMIT 1`);
  const publicId = `rev_wa${tag}`;
  await sql(`INSERT INTO reviews (id, public_id, customer_id, product_id, partner_id, rating, title, body, status, verified_purchase, helpful_count, created_at, updated_at)
             VALUES (gen_random_uuid(), $1, $2, $3, $4, 4, 'Smooth process', 'The application process was smooth and the support team answered quickly.', 'APPROVED', true, 0, now(), now())`,
    [publicId, cust!.id, world.product.id, world.partner.id]);

  const voter = randomMobile();
  await customerLoginAs(page, voter);
  await page.goto(`/products/${world.product.slug}`);
  const section = page.locator('section[aria-labelledby="reviews-h"]');
  await expect(section.getByText('Smooth process')).toBeVisible();
  const btn = section.getByRole('button', { name: /Helpful/ });
  await expect(btn).toHaveAttribute('aria-pressed', 'false');
  await btn.click();
  await expect(section.getByRole('button', { name: /Helpful/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(section.getByRole('button', { name: /Helpful \(1\)/ })).toBeVisible();
  await page.reload();
  await expect(section.getByRole('button', { name: /Helpful/ })).toHaveAttribute('aria-pressed', 'true'); // survives a reload
  await section.getByRole('button', { name: /Helpful/ }).click();
  await expect(section.getByRole('button', { name: /Helpful \(0\)/ })).toBeVisible();
  expect((await sql<{ helpful_count: number }>(`SELECT helpful_count FROM reviews WHERE public_id = $1`, [publicId]))[0]!.helpful_count).toBe(0);
  // the author cannot vote on their own review: the button is offered, the server refuses
  await authorPage.goto(`/products/${world.product.slug}`);
  await authorPage.locator('section[aria-labelledby="reviews-h"]').getByRole('button', { name: /Helpful/ }).click();
  expect((await sql<{ helpful_count: number }>(`SELECT helpful_count FROM reviews WHERE public_id = $1`, [publicId]))[0]!.helpful_count).toBe(0);
  await noSeriousA11y(page, 'product reviews');

  // partner owner is invited, replies; the reply is hidden until a moderator approves
  const email = `owner-wa${uniq()}@lender.example.test`;
  await withStepUp(A, () => A.post(`/admin/partners/${world.partner.id}/users`, { email, fullName: 'Lender Owner', role: 'OWNER' }));
  let link = '';
  await expect.poll(() => { try { link = lastEmailLink(email, /reset-password\?token=/); return link; } catch { return ''; } }, { timeout: 30_000 }).toContain('token=');
  const pctx = await browser.newContext(); const pp = await pctx.newPage();
  await pp.goto(new URL(link).pathname + new URL(link).search);
  await pp.getByLabel(/^New password/).fill(PASSWORD);
  await pp.getByLabel('Confirm new password').fill(PASSWORD);
  await pp.getByRole('button', { name: 'Update password' }).click();
  await expect(pp).toHaveURL(/\/portal\/login/);
  await pp.goto('/partner/login');
  await pp.getByLabel('Work email').fill(email);
  await pp.getByLabel('Password').fill(PASSWORD);
  await pp.getByRole('button', { name: 'Continue' }).click();
  await pp.getByLabel('Authenticator code').waitFor();
  const secret = (await pp.locator('code').first().innerText()).trim();
  for (let attempt = 0; attempt < 2; attempt++) {
    while (30_000 - (Date.now() % 30_000) < 2500) await pp.waitForTimeout(500);
    await pp.getByLabel('Authenticator code').fill(totp(secret));
    await pp.getByRole('button', { name: /Verify/ }).click();
    if (await pp.waitForURL(/\/partner\/dashboard/, { timeout: 6000 }).then(() => true, () => false)) break;
    await pp.waitForTimeout(31_000);
  }
  await expect(pp).toHaveURL(/\/partner\/dashboard/);
  await pp.getByRole('link', { name: 'Reviews & questions' }).click();
  await expect(pp.getByRole('heading', { level: 1, name: 'Reviews and questions' })).toBeVisible();
  await expect(pp.getByText('Smooth process')).toBeVisible();
  await noSeriousA11y(pp, '/partner/reviews');
  await pp.getByLabel('Reply on behalf of your organisation').fill('Thank you for the kind words; we are glad the process went well.');
  await pp.getByRole('button', { name: 'Submit for review' }).click();
  await expect(pp.getByText('Awaiting moderation').first()).toBeVisible();
  await expect(pp.getByLabel('Reply on behalf of your organisation')).toHaveCount(0); // one reply only

  await page.goto(`/products/${world.product.slug}`);
  await expect(section.getByText('Smooth process')).toBeVisible();
  await expect(section.getByText(/Reply from/)).toHaveCount(0);

  const staffPage = await (await browser.newContext()).newPage();
  await staffLogin(staffPage);
  await staffPage.goto('/admin/reviews?status=APPROVED');
  await expect(staffPage.getByText(/Partner reply \(awaiting moderation\)/)).toBeVisible();
  await staffPage.getByRole('button', { name: /Approve reply/ }).click();
  await expect(staffPage.getByText('Partner reply published')).toBeVisible();

  await page.reload();
  await expect(section.getByText(`Reply from ${world.partner.displayName}:`)).toBeVisible();
  await expect(section.getByText('we are glad the process went well')).toBeVisible();
});
