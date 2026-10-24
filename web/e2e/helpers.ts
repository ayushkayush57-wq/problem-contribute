import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOTP, Secret } from 'otpauth';
import { expect, type Page } from '@playwright/test';

const root = resolve(import.meta.dirname, '../..');
export const API = process.env.E2E_API_URL ?? 'http://localhost:3100/api/v1';
const STATE_DIR = process.env.E2E_STATE_DIR ?? import.meta.dirname;
const STATE = resolve(STATE_DIR, '.state.json');
type State = Record<string, { secret?: string }>;
const load = (): State => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, 'utf8')) : {});
const save = (s: State) => { mkdirSync(resolve(STATE, '..'), { recursive: true }); writeFileSync(STATE, JSON.stringify(s)); };

export const STAFF = { email: 'e2e-admin@fincaploan.test', name: 'E2E Admin', password: 'E2eAdminPassw0rd!x' };
export const STAFF2 = { email: 'e2e-admin2@fincaploan.test', name: 'E2E Admin Two', password: 'E2eAdminPassw0rd!y' };
export const STAFF3 = { email: 'e2e-admin3@fincaploan.test', name: 'E2E Admin Three', password: 'E2eAdminPassw0rd!z' };

/** Idempotently creates a super_admin through the backend's own script (needs the same DATABASE_URL/JWT_SECRET/ENCRYPTION_KEY env as the API). */
export function ensureStaff(u: typeof STAFF) {
  execFileSync('pnpm', ['-s', 'create-admin'], { cwd: root, env: { ...process.env, ADMIN_EMAIL: u.email, ADMIN_NAME: u.name, ADMIN_PASSWORD: u.password }, stdio: 'pipe' });
}
export const totp = (secret: string) => new TOTP({ secret: Secret.fromBase32(secret), digits: 6, period: 30, algorithm: 'SHA1' }).generate();
const stepFile = resolve(STATE_DIR, '.steps.json');
const readSteps = (): Record<string, number> => (existsSync(stepFile) ? JSON.parse(readFileSync(stepFile, 'utf8')) : {});
const lastStep = { get: (k: string) => readSteps()[k], set: (k: string, v: number) => writeFileSync(stepFile, JSON.stringify({ ...readSteps(), [k]: v })) };
/** The API rejects a TOTP time-step that was already used (replay protection): wait for a fresh 30s window per user. */
async function freshCode(u: { email: string }, secret: string): Promise<string> {
  const step = () => Math.floor(Date.now() / 30_000);
  while (lastStep.get(u.email) === step() || 30_000 - (Date.now() % 30_000) < 2500) await new Promise((r) => setTimeout(r, 500));
  lastStep.set(u.email, step());
  return totp(secret);
}
/** Answers the step-up prompt (403 STEP_UP_REQUIRED) if the UI shows it, otherwise does nothing. */
export async function stepUpIfAsked(page: Page, u = STAFF) {
  const dlg = page.getByRole('dialog', { name: /Confirm it/ });
  if (!(await dlg.waitFor({ timeout: 4000 }).then(() => true, () => false))) return;
  await dlg.getByLabel(/authenticator code/i).fill(await freshCode(u, load()[u.email]!.secret!));
  await dlg.getByRole('button', { name: 'Verify' }).click();
  await dlg.waitFor({ state: 'hidden' });
}

/** Signs a staff member in through the real UI, enrolling TOTP on first use and remembering the secret. */
export async function staffLogin(page: Page, u = STAFF) {
  await page.goto('/admin/login');
  await page.getByLabel('Work email').fill(u.email);
  await page.getByLabel('Password').fill(u.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  const state = load();
  await page.getByLabel('Authenticator code').waitFor();
  if ((await page.getByText('Set up your authenticator').count()) > 0) {
    const secret = (await page.locator('code').first().innerText()).trim();
    state[u.email] = { secret }; save(state);
  }
  const secret = state[u.email]?.secret;
  if (!secret) throw new Error(`No stored TOTP secret for ${u.email}; delete the user (or the DB) and rerun.`);
  // A code can straddle a 30s boundary between generation and submission; retry once with the next window's code.
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.getByLabel('Authenticator code').fill(await freshCode(u, secret));
    await page.getByRole('button', { name: /Verify/ }).click();
    if (await page.waitForURL(/\/admin(\/)?$/, { timeout: 6000 }).then(() => true, () => false)) break;
  }
  await expect(page).toHaveURL(/\/admin(\/)?$/);
}

/** Latest customer OTP printed by the dev SMS simulator (needs LOG_LEVEL=debug and E2E_API_LOG pointing at the API log). */
export function lastOtp(phoneLast4: string): string {
  const log = process.env.E2E_API_LOG; if (!log) throw new Error('Set E2E_API_LOG to the API log file');
  const lines = readFileSync(log, 'utf8').split('\n').filter((l) => l.includes(`SMS to ***${phoneLast4}`));
  const m = lines.at(-1)?.match(/\b(\d{6})\b/); if (!m) throw new Error('OTP not found in API log');
  return m[1]!;
}
export const randomMobile = () => `9${Math.floor(100000000 + Math.random() * 899999999)}`;

/** Direct API session for test SETUP only (the assertions in specs still go through the UI). */
export async function apiStaff(u: typeof STAFF) {
  const post = async (path: string, body: unknown, token?: string) => {
    const r = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
    const text = await r.text(); return { status: r.status, body: text ? JSON.parse(text) : null };
  };
  const secret = load()[u.email]?.secret; if (!secret) throw new Error('staff not enrolled yet: run a UI login first');
  // A TOTP step can be consumed by another helper (UI login, step-up); on a replay the API answers 401, so retry once with the next window's code.
  let token = '';
  for (let attempt = 0; attempt < 3 && !token; attempt++) {
    const l = await post('/auth/login', { email: u.email, password: u.password });
    if (!l.body?.mfaToken) throw new Error(`API login for ${u.email} failed: ${l.status}`);
    const v = await post('/auth/mfa/verify', { mfaToken: l.body.mfaToken, code: await freshCode(u, secret) });
    if (v.status === 200 && v.body?.accessToken) token = v.body.accessToken as string;
  }
  if (!token) throw new Error(`API MFA verification for ${u.email} kept failing`);
  return {
    token,
    post: async (path: string, body?: unknown) => { const r = await post(path, body ?? {}, token); if (r.status >= 400) throw new Error(`${path} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body?.data; },
    get: async (path: string) => { const r = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } }); if (!r.ok) throw new Error(`${path} -> ${r.status}`); return (await r.json()).data; },
    put: async (path: string, body: unknown) => { const r = await fetch(`${API}${path}`, { method: 'PUT', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(`PUT ${path} -> ${r.status} ${await r.text()}`); return (await r.json()).data; },
    stepUp: async () => { const r = await post('/auth/step-up', { code: await freshCode(u, secret) }, token); if (r.status !== 200) throw new Error('step-up failed'); },
  };
}
export const newAffiliate = () => {
  const id = Date.now().toString(36);
  return { type: 'AFFILIATE', email: `aff-${id}@example.test`, password: 'AffiliatePassw0rd!', displayName: `E2E Affiliate ${id}`, phone: `+91${randomMobile()}`, acceptTerms: true, termsVersion: '2026-01' };
};

/** Customer session through the real OTP UI (needs E2E_API_LOG). Returns the mobile used. */
export async function customerLogin(page: Page) {
  const mobile = randomMobile();
  await page.goto('/login');
  await page.getByLabel('Mobile number').fill(mobile);
  await page.getByRole('button', { name: 'Send code' }).click();
  await page.getByLabel('6-digit code').waitFor();
  let code = '';
  await expect.poll(() => { try { code = lastOtp(mobile.slice(-4)); return code; } catch { return ''; } }, { timeout: 10_000 }).toMatch(/^\d{6}$/);
  await page.getByLabel('6-digit code').fill(code);
  await page.getByRole('button', { name: 'Verify and sign in' }).click();
  await expect(page).toHaveURL(/\/account/);
  return mobile;
}

/** Registers, has staff approve + activate through the API, then signs the affiliate in via the portal UI. */
export async function activeAffiliate(page: Page, staffA: Awaited<ReturnType<typeof apiStaff>>, staffB: Awaited<ReturnType<typeof apiStaff>>) {
  const aff = newAffiliate();
  const r = await fetch(`${API}/portal/register`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(aff) });
  const publicId = (await r.json()).data.publicId as string;
  const list = await staffA.get(`/admin/publishers?q=${encodeURIComponent(aff.displayName)}`);
  const id = list[0].id as string;
  await staffA.post(`/admin/publishers/${id}/verifications`, { kind: 'IDENTITY', status: 'VERIFIED' });
  await staffA.post(`/admin/publishers/${id}/start-review`);
  await staffB.post(`/admin/publishers/${id}/approve`);
  await staffB.post(`/admin/publishers/${id}/activate`);
  await page.goto('/portal/login');
  await page.getByLabel('Email').fill(aff.email); await page.getByLabel('Password').fill(aff.password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await expect(page).toHaveURL(/\/portal\/dashboard/);
  return { aff, id, publicId };
}
