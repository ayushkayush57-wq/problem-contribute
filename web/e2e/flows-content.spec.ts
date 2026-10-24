import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { deflateSync } from 'node:zlib';
import { API, apiStaff, staffLogin, stepUpIfAsked, STAFF, STAFF2, STAFF3 } from './helpers';

/**
 * Admin content / access / settings / exports / ops workflows, driven through the real UI against the real backend.
 * API calls are used only for setup and for server-side assertions.
 */
test.describe.configure({ mode: 'serial' });
test.setTimeout(300_000);
const uniq = () => Date.now().toString(36) + Math.floor(Math.random() * 1000).toString(36);
type Api = Awaited<ReturnType<typeof apiStaff>>;

let ctxA: BrowserContext, ctxB: BrowserContext, ctxC: BrowserContext;
let A: Page, B: Page, C: Page; // STAFF, STAFF2, STAFF3 (three distinct super_admins)
let apiA: Api, apiB: Api, apiC: Api;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(400_000);
  const open = async (u: typeof STAFF) => { const c = await browser.newContext(); const p = await c.newPage(); await staffLogin(p, u); return { c, p }; };
  const a = await open(STAFF); const b = await open(STAFF2); const c = await open(STAFF3);
  ctxA = a.c; A = a.p; ctxB = b.c; B = b.p; ctxC = c.c; C = c.p;
  apiA = await apiStaff(STAFF); apiB = await apiStaff(STAFF2); apiC = await apiStaff(STAFF3);
});
test.afterAll(async () => { await ctxA?.close(); await ctxB?.close(); await ctxC?.close(); });

const anonPage = async () => { const c = await ctxA.browser()!.newContext(); return c.newPage(); };
const publicContent =(slug: string) => fetch(`${API}/content/${slug}`);
const raw = async (token: string, method: string, path: string, body?: unknown) => {
  const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); return { status: r.status, body: t ? JSON.parse(t) : null };
};
const rowOf = (p: Page, text: string | RegExp) => p.getByRole('row').filter({ hasText: text });

test('CMS: author, draft -> submit -> 2nd admin approves -> 3rd admin publishes (step-up) -> public API + SPA root route; four-eyes refusals; unpublish; archive', async () => {
  const n = uniq();
  await A.goto('/admin/authors');
  await A.getByRole('button', { name: 'New author' }).click();
  const authorName = `E2E Author ${n}`;
  await A.getByLabel(/^Name/).fill(authorName);
  await A.getByLabel(/^Slug/).fill(`e2e-author-${n}`);
  await A.getByLabel('Credentials').fill('CFP, E2E');
  await A.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(A.getByText(authorName).first()).toBeVisible({ timeout: 15_000 });
  expect((await apiA.get('/admin/authors')).find((x: { slug: string }) => x.slug === `e2e-author-${n}`)).toBeTruthy();

  const slug = `e2e-page-${n}`; const title = `E2E Page ${n}`;
  await A.goto('/admin/content/new');
  await A.getByLabel(/^Slug/).fill(slug);
  await A.getByLabel(/^Title/).fill(title);
  await A.getByLabel(/^Body \(Markdown\)/).fill(`## Hello ${n}\n\nThis is **E2E** body text for ${n}.\n\n<script>alert(1)</script>`);
  await A.locator('label', { hasText: /^Author/ }).locator('select').selectOption({ label: authorName });
  await A.getByLabel('Meta title').fill(`E2E meta title ${n}`);
  await A.getByLabel('Meta description').fill(`E2E meta description ${n}`);
  await A.getByRole('button', { name: 'Create draft' }).click();
  await expect(A).toHaveURL(/\/admin\/content\/[0-9a-f-]{36}/, { timeout: 15_000 });
  const id = A.url().match(/content\/([0-9a-f-]{36})/)![1]!;
  expect((await publicContent(slug)).status).toBe(404);

  await A.getByRole('button', { name: 'Submit for review' }).click();
  await expect(A.getByRole('button', { name: 'Approve' })).toBeVisible({ timeout: 15_000 });
  await expect(A.getByRole('button', { name: 'Approve' })).toBeDisabled();
  expect((await raw(apiA.token, 'POST', `/admin/content/${id}/review`, { verdict: 'APPROVED' })).status).toBe(403);

  await B.goto(`/admin/content/${id}`);
  await B.getByRole('button', { name: 'Approve' }).click();
  await expect(B.getByText(/Approved .* by /)).toBeVisible({ timeout: 15_000 });
  await expect(B.getByRole('button', { name: /^Publish/ })).toBeDisabled();
  await apiB.stepUp();
  expect((await raw(apiB.token, 'POST', `/admin/content/${id}/publish`, {})).status).toBe(403);
  expect((await publicContent(slug)).status).toBe(404);

  await C.goto(`/admin/content/${id}`);
  await C.getByRole('button', { name: /^Publish/ }).click();
  await C.getByRole('button', { name: 'Publish now' }).click();
  await stepUpIfAsked(C, STAFF3);
  await expect(C.getByRole('button', { name: 'Unpublish' })).toBeVisible({ timeout: 15_000 });

  const pub = await publicContent(slug);
  expect(pub.status).toBe(200);
  const body = (await pub.json()).data;
  expect(body.title).toBe(title); expect(body.author.name).toBe(authorName);
  expect(body.html).not.toContain('<script');
  await C.goto(`/${slug}`);
  await expect(C.getByRole('heading', { level: 1, name: title })).toBeVisible({ timeout: 15_000 });
  await expect(C.getByText(`E2E body text for ${n}`, { exact: false })).toBeVisible();

  await C.goto(`/admin/content/${id}`);
  await expect(C.getByText('Published content must be unpublished before editing.')).toBeVisible();
  await C.getByRole('button', { name: 'Unpublish' }).click();
  await C.getByRole('dialog').getByRole('button', { name: 'Unpublish' }).click();
  await expect(C.getByRole('button', { name: 'Submit for review' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await publicContent(slug)).status).toBe(404);
  // public responses are cacheable for 60s by design, so check with a visitor whose cache is empty
  const visitor = await anonPage();
  await visitor.goto(`/${slug}`);
  await expect(visitor.getByText('Page not found').first()).toBeVisible({ timeout: 15_000 });
  await visitor.context().close();

  await C.goto(`/admin/content/${id}`);
  await C.getByRole('button', { name: 'Archive' }).click();
  await C.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
  await expect(C.getByText('Archived content is terminal and read-only.')).toBeVisible({ timeout: 15_000 });
  expect((await apiA.get(`/admin/content/${id}`)).status).toBe('ARCHIVED');
  expect((await publicContent(slug)).status).toBe(404);
  expect((await raw(apiA.token, 'PATCH', `/admin/content/${id}`, { title: 'nope nope' })).status).toBe(409);
});

test('CMS: FAQs create -> edit -> publish -> public -> unpublish', async () => {
  const n = uniq();
  const faqsJson = async () => JSON.stringify((await (await fetch(`${API}/faqs?category=e2e`, { headers: { 'cache-control': 'no-cache' } })).json()).data);
  await A.goto('/admin/faqs');
  await A.getByRole('button', { name: 'New FAQ' }).click();
  const q = `E2E question ${n}?`;
  await A.getByLabel(/^Question/).fill(q);
  await A.getByLabel(/^Answer/).fill('The first answer for E2E.');
  await A.getByLabel('Category').fill('e2e');
  await A.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(rowOf(A, q)).toContainText('Unpublished', { timeout: 15_000 });
  expect(await faqsJson()).not.toContain(n);

  await A.getByRole('button', { name: q }).click();
  await A.getByLabel(/^Answer/).fill('The EDITED answer for E2E.');
  await A.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(A.getByRole('dialog')).toBeHidden({ timeout: 15_000 });
  expect((await apiA.get('/admin/faqs')).find((f: { question: string }) => f.question === q).answer).toBe('The EDITED answer for E2E.');

  await rowOf(A, q).getByRole('button', { name: 'Publish' }).click();
  await expect(rowOf(A, q)).toContainText('Published', { timeout: 15_000 });
  await expect.poll(faqsJson).toContain('EDITED answer');
  await rowOf(A, q).getByRole('button', { name: 'Unpublish' }).click();
  await expect(rowOf(A, q)).toContainText('Unpublished', { timeout: 15_000 });
  await expect.poll(faqsJson).not.toContain(n);
});

test('CMS: redirect create -> resolves through the SPA -> loop refused -> delete stops it', async () => {
  const n = uniq();
  const slug = `e2e-target-${n}`; const from = `/e2e-old-${n}`;
  const p = await apiA.post('/admin/content', { type: 'PAGE', slug, title: `Redirect Target ${n}`, bodyMarkdown: `Target body ${n}`, metaTitle: 'meta t', metaDescription: 'meta d' });
  await apiA.post(`/admin/content/${p.id}/submit`);
  await apiB.post(`/admin/content/${p.id}/review`, { verdict: 'APPROVED' });
  await apiC.stepUp(); await apiC.post(`/admin/content/${p.id}/publish`, {});

  await A.goto('/admin/redirects');
  await A.getByRole('button', { name: 'New redirect' }).click();
  await A.getByLabel(/^From path/).fill(from);
  await A.getByLabel(/^To path/).fill(`/${slug}`);
  await A.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(rowOf(A, from)).toContainText('Active', { timeout: 15_000 });
  expect((await (await fetch(`${API}/redirects/resolve?path=${from}`)).json()).data).toMatchObject({ to: `/${slug}`, status: 301 });

  const v1 = await anonPage();
  await v1.goto(from);
  await expect(v1).toHaveURL(new RegExp(`/${slug}$`), { timeout: 15_000 });
  await expect(v1.getByRole('heading', { level: 1, name: `Redirect Target ${n}` })).toBeVisible();
  await v1.context().close();

  // a redirect whose from-path is a published page is refused by the server and the reason is shown
  await A.goto('/admin/redirects');
  await A.getByRole('button', { name: 'New redirect' }).click();
  await A.getByLabel(/^From path/).fill(`/${slug}`);
  await A.getByLabel(/^To path/).fill(from);
  await A.getByRole('dialog').getByRole('button', { name: 'Create' }).click();
  await expect(A.getByRole('dialog').getByText(/published|loop|conflict/i).first()).toBeVisible({ timeout: 15_000 });
  await A.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await rowOf(A, from).getByRole('button', { name: 'Delete' }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(rowOf(A, from)).toContainText('Inactive', { timeout: 15_000 });
  expect((await (await fetch(`${API}/redirects/resolve?path=${from}`)).json()).data).toBeNull();
  const v2 = await anonPage();
  await v2.goto(from);
  await expect(v2.getByText('Page not found').first()).toBeVisible({ timeout: 15_000 });
  await v2.context().close();
  await apiC.post(`/admin/content/${p.id}/archive`);
});

function png(): Buffer {
  const crc = (b: Buffer) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.from([0, 255, 0, 0, 0, 255, 0]);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat([row, row]))), chunk('IEND', Buffer.alloc(0))]);
}

test('CMS: media upload (PNG + alt text) is served publicly; missing alt text and a fake PNG are refused', async () => {
  const n = uniq();
  const file = join(tmpdir(), `e2e-${n}.png`); writeFileSync(file, png());
  await A.goto('/admin/media');
  await A.locator('input[type=file]').setInputFiles(file);
  await A.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(A.getByText('Alt text of at least 3 characters is required')).toBeVisible();
  await A.getByLabel(/^Alt text/).fill(`E2E red green square ${n}`);
  await A.getByRole('button', { name: 'Upload', exact: true }).click();
  const img = A.getByRole('img', { name: `E2E red green square ${n}` });
  await expect(img).toBeVisible({ timeout: 15_000 });
  const src = await img.getAttribute('src');
  expect(src).toMatch(/\/api\/v1\/media\/[0-9a-f-]{36}$/);
  const served = await fetch(`${new URL(API).origin}${src}`);
  expect(served.status).toBe(200); expect(served.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await served.arrayBuffer()).equals(png())).toBe(true);
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(2);

  const fake = join(tmpdir(), `e2e-fake-${n}.png`); writeFileSync(fake, 'this is not a png at all');
  await A.locator('input[type=file]').setInputFiles(fake);
  await A.getByLabel(/^Alt text/).fill('fake image alt');
  await A.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(A.getByRole('alert').first()).toBeVisible({ timeout: 15_000 });
  await expect(A.getByRole('img', { name: 'fake image alt' })).toHaveCount(0);
});

test('CMS: consent text publish (step-up) becomes the version shown at the /enquire consent step; identical text refused', async () => {
  const n = uniq();
  const text = `E2E consent notice ${n}: I agree my details may be used to contact me about this enquiry.`;
  const before = (await (await fetch(`${API}/consent/LEAD_SUBMISSION/current`)).json()).data;
  await A.goto('/admin/consent');
  await A.getByLabel(/^Purpose/).fill('LEAD_SUBMISSION');
  await A.getByLabel(/^Consent text/).fill(text);
  await A.getByRole('button', { name: /Review and publish/ }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(A.getByRole('status').filter({ hasText: 'LEAD_SUBMISSION is now at version' })).toBeVisible({ timeout: 15_000 });
  const after = (await (await fetch(`${API}/consent/LEAD_SUBMISSION/current`)).json()).data;
  expect(after.text).toBe(text); expect(after.version).toBe((before?.version ?? 0) + 1);

  const pg = await anonPage();
  await pg.goto('/enquire/dev-instant-personal-loan');
  await pg.getByLabel(/^Full name/).fill('E2E Consent Checker');
  await pg.getByLabel(/^Mobile number/).fill('9876543210');
  await pg.getByRole('button', { name: 'Continue' }).click();
  await expect(pg.getByText(text)).toBeVisible({ timeout: 15_000 });
  await pg.context().close();

  await A.getByLabel(/^Purpose/).fill('LEAD_SUBMISSION');
  await A.getByLabel(/^Consent text/).fill(text);
  await A.getByRole('button', { name: /Review and publish/ }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Publish' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(A.getByText(/identical/i).first()).toBeVisible({ timeout: 15_000 });
});

test('roles & staff users: custom role create/edit/delete, user create + role assign + disable, all with step-up; limited staff sees only permitted nav and is refused elsewhere', async () => {
  const n = uniq();
  const roleRo = `e2e_ro_${n}`.slice(0, 40); const roleTmp = `e2e_tmp_${n}`.slice(0, 40); const roleAsg = `e2e_asg_${n}`.slice(0, 40);
  const newRole = async (key: string, perm: string) => {
    await A.goto('/admin/roles');
    await A.getByRole('button', { name: 'New role' }).click();
    const d = A.getByRole('dialog');
    await d.getByLabel('Key').fill(key); await d.getByLabel('Name').fill(`E2E ${key}`);
    await d.getByRole('checkbox', { name: perm, exact: true }).check();
    await d.getByRole('button', { name: 'Save role' }).click();
    await stepUpIfAsked(A, STAFF);
    await expect(A.getByRole('listitem').filter({ hasText: key }).first()).toBeVisible({ timeout: 15_000 });
  };
  await newRole(roleRo, 'products:view');
  await newRole(roleTmp, 'products:view');
  await newRole(roleAsg, 'products:view');
  const roles = await apiA.get('/admin/roles');
  expect(roles.find((r: { key: string }) => r.key === roleRo).permissions).toEqual(['products:view']);

  // edit a custom role: rename + add a permission
  await A.getByRole('listitem').filter({ hasText: roleTmp }).getByRole('button', { name: 'Edit' }).click();
  const d = A.getByRole('dialog');
  await d.getByLabel('Name').fill(`E2E renamed ${n}`);
  await d.getByRole('checkbox', { name: 'categories:manage', exact: true }).check();
  await d.getByRole('button', { name: 'Save role' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(A.getByText(`E2E renamed ${n}`)).toBeVisible({ timeout: 15_000 });
  const tmp = (await apiA.get('/admin/roles')).find((r: { key: string }) => r.key === roleTmp);
  expect(tmp.name).toBe(`E2E renamed ${n}`); expect(tmp.permissions.sort()).toEqual(['categories:manage', 'products:view']);

  // create the limited user with the read-only role
  const limited = { email: `e2e-limited-${n}@fincaploan.test`, name: `E2E Limited ${n}`, password: 'LimitedPassw0rd!x1' };
  const other = { email: `e2e-other-${n}@fincaploan.test`, name: `E2E Other ${n}`, password: 'OtherPassw0rd!x1' };
  for (const [u, role] of [[limited, roleRo], [other, null]] as const) {
    await A.goto('/admin/users');
    await A.getByRole('button', { name: 'New staff user' }).click();
    const f = A.getByRole('dialog');
    await f.getByLabel(/^Email/).fill(u.email); await f.getByLabel(/^Full name/).fill(u.name); await f.getByLabel(/^Initial password/).fill(u.password);
    if (role) await f.getByRole('checkbox', { name: new RegExp(role) }).check();
    await f.getByRole('button', { name: 'Create user' }).click();
    await stepUpIfAsked(A, STAFF);
    await expect(rowOf(A, u.email)).toBeVisible({ timeout: 15_000 });
  }
  await expect(rowOf(A, limited.email)).toContainText(roleRo);
  await expect(rowOf(A, other.email)).toContainText('ACTIVE', { ignoreCase: true });

  // assign a role to the second user through the UI
  await rowOf(A, other.email).getByRole('button', { name: 'Add role' }).click();
  await A.getByRole('dialog').getByLabel('Role').selectOption({ label: `E2E ${roleAsg} (${roleAsg})` });
  await A.getByRole('dialog').getByRole('button', { name: 'Assign' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(rowOf(A, other.email)).toContainText(roleAsg, { timeout: 15_000 });

  // an assigned role cannot be deleted (surfaced), an unassigned one can
  await A.goto('/admin/roles');
  await A.getByRole('listitem').filter({ hasText: roleAsg }).getByRole('button', { name: 'Delete' }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(A.getByText(/assigned|in use|still/i).first()).toBeVisible({ timeout: 15_000 });
  expect((await apiA.get('/admin/roles')).some((r: { key: string }) => r.key === roleAsg)).toBe(true);
  await A.keyboard.press('Escape');
  await A.goto('/admin/roles');
  await A.getByRole('listitem').filter({ hasText: roleTmp }).getByRole('button', { name: 'Delete' }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(A.getByRole('listitem').filter({ hasText: roleTmp })).toHaveCount(0, { timeout: 15_000 });
  expect((await apiA.get('/admin/roles')).some((r: { key: string }) => r.key === roleTmp)).toBe(false);

  // disable the second user; they can no longer sign in
  await A.goto('/admin/users');
  await rowOf(A, other.email).getByRole('button', { name: 'Disable' }).click();
  await A.getByRole('dialog').getByRole('button', { name: 'Disable' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(rowOf(A, other.email)).toContainText(/DISABLED/i, { timeout: 15_000 });
  const login = await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: other.email, password: other.password }) });
  expect(login.status).toBeGreaterThanOrEqual(400);

  // permission-limited staff: real login with TOTP enrolment, restricted nav, Forbidden by URL, API 403
  const lc = await ctxA.browser()!.newContext(); const L = await lc.newPage();
  await staffLogin(L, limited);
  const navLinks = L.getByRole('complementary').getByRole('link');
  await expect(navLinks.filter({ hasText: /^Products$/ })).toBeVisible();
  for (const hidden of ['Staff users', 'Roles & permissions', 'Settings & flags', 'Pages & articles', 'Exports', 'Partners', 'Audit log', 'Payouts', 'Teams & routing'])
    await expect(navLinks.filter({ hasText: new RegExp(`^${hidden.replace(/[&]/g, '\\$&')}$`) }), hidden).toHaveCount(0);
  await L.goto('/admin/products');
  await expect(L.getByRole('heading', { name: /Products/ }).first()).toBeVisible();
  for (const url of ['/admin/users', '/admin/roles', '/admin/settings', '/admin/content', '/admin/exports', '/admin/audit']) {
    await L.goto(url);
    await expect(L.getByText('You don’t have access to this page'), url).toBeVisible({ timeout: 15_000 });
  }
  const apiL = await apiStaff(limited);
  expect((await raw(apiL.token, 'GET', '/admin/users')).status).toBe(403);
  expect((await raw(apiL.token, 'GET', '/admin/settings')).status).toBe(403);
  expect((await raw(apiL.token, 'POST', '/admin/content', { type: 'PAGE', slug: 'zz-nope', title: 'nope', bodyMarkdown: 'x' })).status).toBe(403);
  expect((await raw(apiL.token, 'GET', '/admin/products?pageSize=1')).status).toBe(200);
  await lc.close();
});

test('settings: immediate change applies; approval-required change returns 202, appears in approvals, is applied after a second admin approves (step-up); feature flag set', async () => {
  const settingOf = async (key: string) => (await apiA.get('/admin/settings')).find((s: { key: string }) => s.key === key);
  const edit = async (page: Page, key: string, value: string, who: typeof STAFF) => {
    await page.goto('/admin/settings');
    await rowOf(page, key).getByRole('button', { name: 'Edit' }).click();
    await page.getByRole('dialog').getByLabel(/^Value/).fill(value);
    await page.getByRole('dialog').getByRole('button', { name: /^(Save|Submit for approval)$/ }).click();
    await stepUpIfAsked(page, who);
  };

  // immediate setting
  const immediate = 'leads.dedupe_window_days'; const iv = String(40 + (Date.now() % 50));
  expect((await settingOf(immediate)).requiresApproval).toBe(false);
  await edit(A, immediate, iv, STAFF);
  await expect(A.getByText('Setting applied')).toBeVisible({ timeout: 15_000 });
  await expect(rowOf(A, immediate)).toContainText(iv);
  expect((await settingOf(immediate)).value).toBe(Number(iv));
  // out-of-range value is rejected by the server and nothing changes
  await edit(A, immediate, '9999', STAFF);
  await expect(A.getByText(/Invalid value|must not be greater|range/i).first()).toBeVisible({ timeout: 15_000 });
  await A.keyboard.press('Escape');
  expect((await settingOf(immediate)).value).toBe(Number(iv));

  // approval-required setting
  const gated = 'retention.job_success_days'; const gv = String(15 + (Date.now() % 40));
  const before = (await settingOf(gated)).value;
  expect((await settingOf(gated)).requiresApproval).toBe(true);
  await edit(A, gated, gv, STAFF);
  await expect(A.getByText('Sent for approval.').first()).toBeVisible({ timeout: 15_000 });
  expect((await settingOf(gated)).value).toBe(before); // not applied yet
  const pending = (await settingOf(gated)).pendingApproval;
  expect(pending.payload.value).toBe(Number(gv));

  // requester cannot decide their own request (server) ; request is listed for other admins
  await B.goto('/admin/approvals');
  await rowOf(B, 'Setting change').first().waitFor({ timeout: 15_000 });
  await B.goto(`/admin/approvals/${pending.id}`);
  await expect(B.getByRole('button', { name: 'Approve' })).toBeVisible({ timeout: 15_000 });
  await apiA.stepUp();
  expect((await raw(apiA.token, 'POST', `/admin/approvals/${pending.id}/approve`, {})).status).toBe(403);
  await B.getByRole('button', { name: 'Approve' }).click();
  await B.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
  await stepUpIfAsked(B, STAFF2);
  await expect(B.getByText('Decision recorded').first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(async () => (await settingOf(gated)).value, { timeout: 15_000 }).toBe(Number(gv));
  expect((await settingOf(gated)).pendingApproval).toBeNull();

  // feature flag
  const key = `e2e.flag-${uniq()}`;
  await A.goto('/admin/settings');
  await A.getByRole('button', { name: 'New flag' }).click();
  const d = A.getByRole('dialog');
  await d.getByLabel('Key').fill(key); await d.getByLabel('Description').fill('E2E flag');
  await d.getByRole('checkbox', { name: 'Enabled' }).check();
  await d.getByRole('button', { name: 'Save' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(rowOf(A, key)).toContainText('On', { timeout: 15_000 });
  expect((await apiA.get('/admin/feature-flags')).find((f: { key: string }) => f.key === key)).toMatchObject({ enabled: true, description: 'E2E flag' });
  await rowOf(A, key).getByRole('button', { name: 'Edit' }).click();
  await A.getByRole('dialog').getByRole('checkbox', { name: 'Enabled' }).uncheck();
  await A.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await stepUpIfAsked(A, STAFF);
  await expect(rowOf(A, key)).toContainText('Off', { timeout: 15_000 });
});

test('exports: LEADS export completes via the worker; CSV has header, neutralises formula injection, and masks PII unless sensitive:view', async () => {
  const n = uniq();
  const phone = `9${Math.floor(100000000 + Math.random() * 899999999)}`;
  const evilName = `=HYPERLINK("http://evil.test","click") ${n}`;
  const consent = (await (await fetch(`${API}/consent/LEAD_SUBMISSION/current`)).json()).data;
  const lr = await fetch(`${API}/leads`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ name: evilName, phone, email: `exp-${n}@example.test`, city: '+CityPlus', productSlug: 'dev-instant-personal-loan', consents: [{ purpose: consent.purpose, version: consent.version, granted: true }] }) });
  expect(lr.status, await lr.clone().text()).toBeLessThan(300);
  const ref = (await lr.json()).data.reference as string;

  const runExport = async (page: Page, who: typeof STAFF) => {
    await page.goto('/admin/exports');
    const purpose = `E2E export check ${uniq()}`;
    await page.getByLabel(/^Purpose/).fill(purpose);
    await page.getByRole('button', { name: 'Request export' }).click();
    const row = rowOf(page, purpose);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toContainText(/Completed/i, { timeout: 60_000 });
    const resp = page.waitForResponse((r) => /\/admin\/exports\/[^/]+\/download-url/.test(r.url()));
    await row.getByRole('button', { name: /Download/ }).click();
    const url = ((await (await resp).json()) as { data: { url: string } }).data.url;
    for (const pg of page.context().pages()) if (pg !== page) await pg.close();
    expect(url).toMatch(/^https?:\/\//);
    const res = await fetch(url);
    expect(res.status).toBe(200); expect(res.headers.get('content-type')).toContain('text/csv');
    void who;
    return { csv: await res.text(), row };
  };

  // super_admin holds sensitive:view -> PII included, still formula-safe
  const full = await runExport(A, STAFF);
  expect(full.csv.split('\n')[0]).toBe('lead_ref,created_at,status,vertical,source,category,name,phone,email,city');
  const line = full.csv.split('\n').find((l) => l.includes(ref))!;
  expect(line, 'exported lead row').toBeTruthy();
  expect(line).toContain(`"'=HYPERLINK(""http://evil.test"",""click"") ${n}"`); // leading apostrophe defuses the formula
  expect(line).toContain(`'+CityPlus`);
  expect(line).toContain(phone); expect(line).toContain(`exp-${n}@example.test`);
  await expect(full.row).toContainText('Contains PII');

  // a custom role with export rights but WITHOUT sensitive:view gets masked data
  const roleKey = `e2e_exp_${n}`.slice(0, 40);
  await apiA.stepUp();
  const perms: string[] = ['data:export', 'leads:view_all'];
  await apiA.post('/admin/roles', { key: roleKey, name: `E2E ${roleKey}`, permissions: perms });
  const roleId = (await apiA.get('/admin/roles')).find((r: { key: string }) => r.key === roleKey).id;
  const u = { email: `e2e-exp-${n}@fincaploan.test`, name: `E2E Exporter ${n}`, password: 'ExporterPassw0rd!x1' };
  await apiA.post('/admin/users', { email: u.email, fullName: u.name, password: u.password, roleIds: [roleId] });
  const ec = await ctxA.browser()!.newContext(); const E = await ec.newPage();
  await staffLogin(E, u);
  const masked = await runExport(E, u);
  expect(masked.csv.split('\n')[0]).toBe('lead_ref,created_at,status,vertical,source,category,name,phone,email,city');
  const ml = masked.csv.split('\n').find((l) => l.includes(ref))!;
  expect(ml, 'masked export still lists the lead').toBeTruthy();
  expect(ml).not.toContain(phone); expect(ml).not.toContain('example.test'); expect(ml).not.toContain('evil.test'); expect(ml).not.toContain('CityPlus');
  await expect(masked.row).toContainText('Masked');
  await ec.close();
});

test('teams & routing: create team, add member, create routing rule; notification template edit; retention preview (no purge)', async () => {
  const n = uniq(); const team = `E2E Team ${n}`;
  await A.goto('/admin/teams');
  await A.getByLabel('New team name').fill(team);
  await A.getByRole('button', { name: 'Create', exact: true }).click();
  const card = A.locator('div.rounded-xl', { has: A.getByRole('heading', { name: new RegExp(team) }) });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole('button', { name: 'Add / update member' }).click();
  await A.getByRole('dialog').getByLabel('Staff member').selectOption({ label: `${STAFF2.name} (${STAFF2.email})` });
  await A.getByRole('dialog').getByLabel('Max open leads').fill('7');
  await A.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(card.getByRole('cell', { name: '7', exact: true })).toBeVisible({ timeout: 15_000 });
  const t = (await apiA.get('/admin/teams')).find((x: { name: string }) => x.name === team);
  expect(t.members).toHaveLength(1); expect(t.members[0]).toMatchObject({ active: true, maxOpenLeads: 7 });

  const rule = `E2E rule ${n}`;
  await A.getByRole('button', { name: 'New rule' }).click();
  const d = A.getByRole('dialog');
  await d.getByLabel(/^Name/).fill(rule); await d.getByLabel(/^Priority/).fill('9000');
  await d.getByLabel(/^Team/).selectOption({ label: team });
  await d.getByLabel(/^Vertical/).selectOption('LOAN'); await d.getByLabel(/^City/).fill('Pune');
  await d.getByRole('button', { name: 'Save rule' }).click();
  await expect(A.getByRole('listitem').filter({ hasText: rule })).toContainText(`Team: ${team}`, { timeout: 15_000 });
  const r = (await apiA.get('/admin/routing-rules')).find((x: { name: string }) => x.name === rule);
  expect(r).toMatchObject({ priority: 9000, active: true, teamId: t.id, conditions: { vertical: 'LOAN', city: 'Pune' } });

  // notification template edit -> new version
  await A.goto('/admin/notifications');
  const tpls = await apiA.get('/admin/notification-templates');
  const tpl = tpls.find((x: { channel: string }) => x.channel === 'EMAIL') ?? tpls[0];
  await rowOf(A, tpl.key).filter({ hasText: tpl.channel }).first().getByRole('button', { name: 'Edit' }).click();
  const body = `${tpl.body}\nE2E-edit-${n}`;
  await A.getByRole('dialog').getByLabel(/^Body/).fill(body);
  await A.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(A.getByRole('dialog')).toBeHidden({ timeout: 15_000 });
  const after = (await apiA.get('/admin/notification-templates')).find((x: { key: string; channel: string }) => x.key === tpl.key && x.channel === tpl.channel);
  expect(after.version).toBe(tpl.version + 1); expect(after.body).toContain(`E2E-edit-${n}`);

  // retention preview only
  const prev = await apiA.get('/admin/retention/preview');
  await A.goto('/admin/maintenance');
  await expect(A.getByRole('table', { name: 'Retention categories' })).toBeVisible({ timeout: 15_000 });
  await expect(A.getByRole('table', { name: 'Retention categories' }).getByRole('row')).toHaveCount(prev.categories.length + 1);
  await expect(A.getByRole('button', { name: 'Run purge now' })).toBeVisible();
});

test('reports: every report renders from GET /admin/reports/:name', async () => {
  const names: string[] = await apiA.get('/admin/reports');
  expect(names.length).toBeGreaterThanOrEqual(7);
  for (const name of names) {
    const wait = A.waitForResponse((r) => r.url().includes(`/admin/reports/${name}`) && r.request().method() === 'GET');
    await A.goto(`/admin/reports/${name}`);
    expect((await wait).status(), name).toBe(200);
    await expect(A.getByRole('heading', { level: 1 }).first(), name).toBeVisible({ timeout: 15_000 });
    await expect(A.getByText(/something went wrong|could not load|failed/i), `${name} error state`).toHaveCount(0);
    // rows from the server -> table/chart/definitions; no rows -> the honest empty state
    const payload = await apiA.get(`/admin/reports/${name}`);
    const hasRows = Array.isArray(payload.rows) ? payload.rows.length > 0 : true;
    if (hasRows) await expect(A.locator('main table, main [role=img], main dl').first(), name).toBeVisible({ timeout: 15_000 });
    else await expect(A.getByText('Nothing here yet').first(), `${name} honest empty state`).toBeVisible({ timeout: 15_000 });
  }
  await A.goto('/admin/reports/leads?groupBy=category');
  const grouped = await apiA.get('/admin/reports/leads?groupBy=category');
  // A chart only exists when the server returned rows; an empty database must show the honest empty state instead.
  if (Array.isArray(grouped.rows) && grouped.rows.length > 0) await expect(A.getByRole('img', { name: /Chart of created/ })).toBeVisible({ timeout: 15_000 });
  else await expect(A.getByText('Nothing here yet').first()).toBeVisible({ timeout: 15_000 });
  await A.goto('/admin/reports');
  for (const name of names) await expect(A.getByRole('link', { name: new RegExp(name.replace(/-/g, '.'), 'i') }).first()).toBeVisible();
});
