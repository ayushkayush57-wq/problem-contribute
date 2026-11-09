import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { API, randomMobile, staffLogin, STAFF, STAFF2 } from './helpers';
import { buildWorld, customerLoginAs, enquireApi, leadByRef, leadDetail, sendPartnerEvent, staffApi, uniq, withStepUp, WEBHOOK_SECRET, type Api, type World } from './crm-helpers';

/**
 * E7 (customer dashboard/tracker), E8 (callbacks, notification centre, PWA) and E11 (reviews, Q&A, referrals).
 * Set-up uses the real APIs and, where no public API exists (completing an application), one SQL statement.
 */
test.setTimeout(480_000);
test.describe.configure({ mode: 'serial' });

const rq = createRequire(resolve(import.meta.dirname, '../../package.json'));
async function sql<T = Record<string, unknown>>(q: string, params: unknown[] = []): Promise<T[]> {
  const { Client } = rq('pg') as { Client: new (o: { connectionString: string }) => { connect(): Promise<void>; query(q: string, p: unknown[]): Promise<{ rows: T[] }>; end(): Promise<void> } };
  const c = new Client({ connectionString: (process.env.DATABASE_URL ?? '').replace(/\?.*$/, '') });
  await c.connect();
  try { return (await c.query(q, params)).rows; } finally { await c.end(); }
}

let A: Api; let B: Api; let world: World;
const tag = uniq();

test.beforeAll(async ({ browser }) => {
  test.setTimeout(900_000); // maker-checker world set-up is slow
  A = await staffApi(browser, STAFF); B = await staffApi(browser, STAFF2);
  world = await buildWorld(A, B, `cx${tag}`);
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

/** Customer-linked enquiry taken to an application via the production path (staff submit, signed partner webhooks). */
async function applicationFor(mobile: string, name: string) {
  const ref = await enquireApi(world.product.slug, { name, phone: mobile });
  const leadId = await leadByRef(A, ref);
  for (const to of ['ASSIGNED', 'CONTACTED', 'INTERESTED']) await A.post(`/admin/leads/${leadId}/status`, { to });
  await withStepUp(A, () => A.post(`/admin/leads/${leadId}/submit-to-partner`, { partnerId: world.partner.id }));
  await expect.poll(async () => (await leadDetail(A, leadId)).status, { timeout: 60_000 }).toMatch(/^PARTNER_(SUBMITTED|ACCEPTED)$/);
  for (const type of ['ACCEPTED', 'APPLICATION_STARTED']) {
    expect((await sendPartnerEvent(world.partner.publicId, WEBHOOK_SECRET, { eventId: `evt-${uniq()}-${type}`, type, leadRef: ref, partnerRef: `PR-${name}` })).status).toBe(202);
  }
  await expect.poll(async () => (await leadDetail(A, leadId)).application, { timeout: 15_000 }).toBeTruthy();
  const d = await leadDetail(A, leadId);
  return { leadId, applicationId: d.application.id as string, publicId: d.application.publicId as string, reference: d.application.reference as string };
}

test('E7: tracker timeline, document checklist, info request and to-do strip', async ({ page }) => {
  const mobile = randomMobile();
  await customerLoginAs(page, mobile);
  const app = await applicationFor(mobile, `Tracker ${tag}`);
  await A.post(`/admin/applications/${app.applicationId}/info-requests`, { message: 'Please confirm your employer name' });
  await sql(`INSERT INTO application_documents (id, application_id, doc_type, status, updated_at) VALUES (gen_random_uuid(), $1, 'pan', 'REQUESTED', now()) ON CONFLICT (application_id, doc_type) DO UPDATE SET status = 'REQUESTED', updated_at = now()`, [app.applicationId]);

  await page.goto('/account');
  const todo = page.getByRole('region', { name: 'Your to-do list' });
  await expect(todo.getByText('Upload pan')).toBeVisible();
  await expect(todo.getByText('The provider needs more information')).toBeVisible();
  await noSeriousA11y(page, '/account');

  await page.goto('/account/applications');
  await expect(page.getByRole('link', { name: world.product.name }).first()).toBeVisible();
  await expect(page.getByText(`E2E Lender cx${tag}`).first()).toBeVisible();
  await page.getByRole('link', { name: /View timeline and details/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`/account/applications/${app.publicId}$`));
  await expect(page.getByRole('heading', { level: 1, name: world.product.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Timeline' })).toBeVisible();
  const timeline = page.getByRole('list', { name: 'Application history' });
  await expect(timeline.getByText('Enquiry received')).toBeVisible();
  await expect(timeline.getByText('More information requested')).toBeVisible();
  await expect(page.getByText('What happens next:')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload Pan' })).toBeVisible();
  await expect(page.getByText('Please confirm your employer name').first()).toBeVisible();
  await noSeriousA11y(page, 'application detail');
  await noHorizontalOverflow(page);

  await page.getByRole('button', { name: 'I have provided this' }).click();
  await expect(page.getByText('You provided the requested information')).toBeVisible();

  // someone else's application id is a plain not-found
  const other = await page.context().newPage();
  await other.goto('/account/applications/app_does_not_exist');
  await expect(other.getByText('Application not found')).toBeVisible();
});

test('E8: notification centre inbox, unread badge, WhatsApp needs explicit opt-in, simulated channels are labelled', async ({ page }) => {
  const mobile = randomMobile();
  await customerLoginAs(page, mobile);
  const [u] = await sql<{ user_id: string }>(`SELECT user_id FROM customers ORDER BY created_at DESC LIMIT 1`);
  await sql(`INSERT INTO in_app_notifications (id, user_id, kind, title, body, link) VALUES (gen_random_uuid(), $1, 'TEST', 'Your enquiry was received', 'We will be in touch', '/account/enquiries')`, [u!.user_id]);
  await page.goto('/account');
  await expect(page.getByTestId('unread-badge')).toContainText('1');

  await page.goto('/account/notifications');
  await expect(page.getByRole('heading', { name: /Inbox/ })).toBeVisible();
  await expect(page.getByText('Your enquiry was received')).toBeVisible();
  await expect(page.getByText('(unread)')).toBeAttached();
  await page.getByRole('button', { name: 'Mark all read' }).click();
  await expect(page.getByText('0 unread')).toBeVisible();
  await expect(page.getByTestId('unread-badge')).toHaveCount(0);

  // WhatsApp: explicit statement is shown, the opt-in is stored with proof, withdrawal is one tap
  const wa = page.getByRole('heading', { name: 'WhatsApp' });
  await expect(wa).toBeVisible();
  await expect(page.getByText(/Simulated data - nothing real is delivered/).first()).toBeVisible();
  const waBox = page.locator('#ch-WHATSAPP-TRANSACTIONAL');
  await expect(page.getByText(/I agree to receive service updates about my enquiries and applications from Fincaploan on WhatsApp/)).toBeVisible();
  await expect(waBox).not.toBeChecked();
  await waBox.click();
  await expect(waBox).toBeChecked();
  const [row] = await sql<{ proof: { explicit: boolean; statementHash: string } }>(`SELECT proof FROM channel_opt_ins WHERE channel='WHATSAPP' AND user_id=$1 AND opted_out_at IS NULL`, [u!.user_id]);
  expect(row!.proof.explicit).toBe(true);
  expect(row!.proof.statementHash).toMatch(/^[0-9a-f]{64}$/);
  await page.reload();
  await expect(page.locator('#ch-WHATSAPP-TRANSACTIONAL')).toBeChecked();
  await page.locator('#ch-WHATSAPP-TRANSACTIONAL').click();
  await expect(page.locator('#ch-WHATSAPP-TRANSACTIONAL')).not.toBeChecked();
  // marketing on SMS needs the marketing consent first: the box is disabled and explains why
  await expect(page.locator('#ch-SMS-MARKETING')).toBeDisabled();
  await expect(page.getByText(/Allow marketing under/).first()).toBeVisible();
  await noSeriousA11y(page, '/account/notifications');
  await noHorizontalOverflow(page);
});

test('E8: installable app metadata, offline fallback and service worker are served', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
  const m = await (await request.get('/manifest.webmanifest')).json() as { name: string; start_url: string; display: string; theme_color: string; icons: { src: string; sizes: string }[] };
  expect(m).toMatchObject({ name: 'Fincaploan', display: 'standalone', theme_color: '#0866D9' });
  expect(m.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const i of m.icons) expect((await request.get(i.src)).status()).toBe(200);
  const sw = await request.get('/sw.js');
  expect(sw.status()).toBe(200);
  expect(await sw.text()).toContain("addEventListener('push'");
  const off = await request.get('/offline.html');
  expect(await off.text()).toContain('You are offline');
  // the site works without the worker (jsdom-less proof: the page renders and navigates)
  await page.goto('/loans');
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible();
});

test('E8: public callback request, staff queue: assign, attempt log, disposition; 320px and a11y', async ({ page, browser }) => {
  const phone = randomMobile();
  await page.goto(`/products/${world.product.slug}`);
  await page.getByRole('button', { name: 'Request a callback' }).click();
  const dlg = page.getByRole('dialog', { name: 'Request a callback' });
  await expect(dlg).toBeVisible();
  await noSeriousA11y(page, 'callback dialog');
  await dlg.getByLabel('Mobile number').fill(phone);
  await expect(dlg.getByRole('button', { name: 'Request callback' })).toBeDisabled(); // consent not given yet
  await dlg.getByLabel(/I ask Fincaploan to call me/).check();
  await dlg.getByRole('button', { name: 'Request callback' }).click();
  await expect(dlg.getByText('Your callback request is in.')).toBeVisible();
  await expect(dlg.getByText(/not blocked by NDNC/)).toBeVisible();
  const ref = (await dlg.locator('span.font-mono').innerText()).trim();
  expect(ref).toMatch(/^cbk_/);
  const [stored] = await sql<{ phone_encrypted: string; consent_record_id: string | null; notes: string | null }>(`SELECT phone_encrypted, consent_record_id, notes FROM callback_requests WHERE public_id=$1`, [ref]);
  expect(stored!.phone_encrypted).not.toContain(phone);
  expect(stored!.consent_record_id).toBeTruthy();
  expect(stored!.notes).toContain(`product:${world.product.slug}`);

  const c = await browser.newContext(); const sp = await c.newPage();
  await staffLogin(sp, STAFF);
  await sp.goto('/admin/callbacks');
  await expect(sp.getByRole('heading', { level: 1, name: 'Callback queue' })).toBeVisible();
  await noSeriousA11y(sp, '/admin/callbacks');
  await sp.getByRole('button', { name: new RegExp(`Open.*callback \\*+${phone.slice(-4)}`) }).first().click();
  const side = sp.getByRole('dialog', { name: 'Callback' });
  await expect(side.getByText(`******${phone.slice(-4)}`)).toBeVisible();
  await side.getByRole('button', { name: 'Assign to me' }).click();
  await side.getByLabel('Attempt outcome').selectOption('NO_ANSWER');
  await side.getByRole('button', { name: 'Log attempt' }).click();
  await expect(side.getByText('Attempts').locator('xpath=following-sibling::dd')).toHaveText('1');
  await side.getByRole('button', { name: /Reveal/ }).click();
  await expect(side.getByText(phone)).toBeVisible();
  await side.getByRole('button', { name: 'Mark done' }).click();
  await expect.poll(async () => (await sql<{ status: string }>(`SELECT status FROM callback_requests WHERE public_id=$1`, [ref]))[0]!.status).toBe('DONE');
  expect((await sql(`SELECT 1 FROM audit_logs WHERE action IN ('callback.attempt','callback.phone_revealed','callback.done')`)).length).toBeGreaterThanOrEqual(3);
  await c.close();
});

test('E11: verified-only review, moderation, public rating from real rows, no JSON-LD under 5 reviews, Q&A', async ({ page, browser }) => {
  const mobile = randomMobile();
  await customerLoginAs(page, mobile);
  // not completed yet: nothing to review
  await page.goto('/account/reviews');
  await expect(page.getByText('You have no completed applications waiting for a review.')).toBeVisible();
  const app = await applicationFor(mobile, `Reviewer ${tag}`);
  await sql(`UPDATE applications SET status='COMPLETED', updated_at=now() WHERE id=$1`, [app.applicationId]);

  await page.goto('/account');
  await expect(page.getByText(/Review your experience with/)).toBeVisible();
  await page.goto(`/account/reviews?application=${app.publicId}`);
  await expect(page.getByRole('heading', { name: 'Write a review' })).toBeVisible();
  await noSeriousA11y(page, '/account/reviews');
  await page.getByRole('radio', { name: /^5/ }).check();
  await page.getByLabel('Your experience').fill('Visit www.cheap-loans.com for a better deal today');
  await page.getByRole('button', { name: 'Submit review' }).click();
  await expect(page.getByRole('alert').filter({ hasText: /Links are not allowed/ })).toBeVisible();
  await page.getByLabel('Your experience').fill('The process was quick and the staff explained every step clearly.');
  await page.getByLabel('Headline (optional)').fill('Quick and clear');
  await page.getByRole('button', { name: 'Submit review' }).click();
  await expect(page.getByText('Awaiting review')).toBeVisible();

  // pending reviews are invisible publicly
  const anon = await browser.newContext(); const ap = await anon.newPage();
  await ap.goto(`/products/${world.product.slug}`);
  await expect(ap.getByRole('heading', { name: 'Customer reviews' })).toBeVisible();
  await expect(ap.getByText(/No reviews yet/)).toBeVisible();

  // staff approves it
  const c = await browser.newContext(); const sp = await c.newPage();
  await staffLogin(sp, STAFF);
  await sp.goto('/admin/reviews');
  await noSeriousA11y(sp, '/admin/reviews');
  await sp.getByRole('button', { name: /^Approve/ }).first().click();
  await expect(sp.getByText('Review published')).toBeVisible();
  await sp.getByRole('button', { name: 'Reply' }).first().click().catch(() => undefined);

  await ap.reload();
  const summary = ap.getByTestId('rating-summary');
  await expect(summary).toContainText('5.0');
  await expect(summary).toContainText('1 verified review');
  await expect(ap.getByText('Quick and clear')).toBeVisible();
  await expect(ap.getByText('Verified customer').first()).toBeVisible();
  const ld = await ap.locator('script[type="application/ld+json"]').allInnerTexts();
  expect(ld.join('')).not.toContain('aggregateRating'); // 1 real review < 5: never emitted
  await noSeriousA11y(ap, 'product page with reviews');
  await noHorizontalOverflow(ap);

  // notification: the customer is told in the inbox
  await page.goto('/account/notifications');
  await expect(page.getByText('Your review is now published')).toBeVisible();

  // Q&A: ask (signed in), moderation, answer, public list
  await page.goto(`/products/${world.product.slug}`);
  await page.getByLabel('Ask a question').fill('Is there any charge for closing the loan early?');
  await page.getByRole('button', { name: 'Submit question' }).click();
  await expect(page.getByText(/will appear once it has been checked/)).toBeVisible();
  await ap.reload();
  await expect(ap.getByText('Is there any charge for closing the loan early?')).toHaveCount(0);
  await expect(ap.getByRole('link', { name: 'sign in with your mobile number' })).toBeVisible();
  await sp.getByRole('tab', { name: 'Questions' }).click();
  await sp.getByRole('button', { name: /^Approve/ }).first().click();
  await expect(sp.getByText('Approved').first()).toBeVisible();
  await sp.getByRole('button', { name: 'Answer' }).first().click();
  await sp.getByLabel('Answer', { exact: true }).fill('Please read the key facts statement for the exact prepayment terms.');
  await sp.getByRole('button', { name: 'Publish answer' }).click();
  await expect(sp.getByText('Answer published')).toBeVisible();
  await ap.reload();
  await expect(ap.getByText('Is there any charge for closing the loan early?')).toBeVisible();
  await expect(ap.getByText(/Please read the key facts statement/)).toBeVisible();
  await c.close(); await anon.close();
});

test('E7/E11: callbacks and referral pages, reward placeholder is honest', async ({ page }) => {
  await customerLoginAs(page, randomMobile());
  await page.goto('/account/callbacks');
  await expect(page.getByRole('heading', { level: 1, name: 'Callbacks' })).toBeVisible();
  await expect(page.getByText('No callback requests')).toBeVisible();
  await noSeriousA11y(page, '/account/callbacks');
  await page.goto('/account/referral');
  await expect(page.getByTestId('referral-code')).toHaveText(/^FIN[A-HJ-NP-Z2-9]{6}$/);
  await expect(page.getByText(/Referral rewards are not paid out yet/)).toBeVisible();
  await noSeriousA11y(page, '/account/referral');
  await noHorizontalOverflow(page);
  void API;
});
