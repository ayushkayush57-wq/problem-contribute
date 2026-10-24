import { createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { API, apiStaff, stepUpIfAsked, STAFF } from './helpers';

const root = resolve(import.meta.dirname, '../..');
export const PAY_SECRET = process.env.PAYMENTS_WEBHOOK_SECRET ?? 'e2e-payments-webhook-secret-0123456789abcdef';
export const PARTNER_SECRET = 'e2e-partner-webhook-secret-0123456789abcdef';

export const signed = (secret: string, body: object, tOffset = 0) => {
  const raw = JSON.stringify(body);
  const t = Math.floor(Date.now() / 1000) + tOffset;
  return { raw, header: `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` };
};
const send = async (path: string, secret: string, body: object, tOffset = 0) => {
  const { raw, header } = signed(secret, body, tOffset);
  const r = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-signature': header }, body: raw });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
export const partnerEvent = (partnerPublicId: string, body: object, secret = PARTNER_SECRET, tOffset = 0) => send(`/webhooks/partners/${partnerPublicId}/events`, secret, body, tOffset);
export const paymentEvent = (body: object, provider = 'simulator', secret = PAY_SECRET, tOffset = 0) => send(`/webhooks/payments/${provider}`, secret, body, tOffset);

/** TEST SETUP ONLY: runs SQL against this stack's own database (DATABASE_URL from the stack env). */
export function sql(query: string, params: unknown[] = []): unknown[] {
  const out = execFileSync('node', ['-e', `const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL.split('?')[0]});await c.connect();const r=await c.query(process.argv[1],JSON.parse(process.argv[2]));console.log(JSON.stringify(r.rows));await c.end()})()`, query, JSON.stringify(params)], { cwd: root, encoding: 'utf8', env: process.env });
  return JSON.parse(out.trim().split('\n').at(-1) || '[]');
}

export type Api = Awaited<ReturnType<typeof apiStaff>>;
const cache = new Map<string, { api: Api; at: number }>();
/** API session per staff user, re-created before the 10 minute access token expires. */
export async function api(u: typeof STAFF): Promise<Api> {
  const hit = cache.get(u.email);
  if (hit && Date.now() - hit.at < 7 * 60_000) return hit.api;
  const a = await apiStaff(u); cache.set(u.email, { api: a, at: Date.now() }); return a;
}
export const formatLocal = (d: Date) => { const p = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };

/** Clicks a confirm button inside the open dialog (optionally filling the reason), answers step-up if asked. */
export async function confirmDialog(page: Page, button: string | RegExp, opts: { reason?: string; stepUp?: typeof STAFF } = {}) {
  const dlg = page.getByRole('dialog').last();
  if (opts.reason !== undefined) await dlg.locator('textarea').fill(opts.reason);
  await dlg.getByRole('button', { name: button }).click();
  if (opts.stepUp) await stepUpIfAsked(page, opts.stepUp);
}
export const toast = (page: Page, text: string | RegExp) => expect(page.locator('[data-sonner-toast]').filter({ hasText: text }).first()).toBeVisible({ timeout: 15_000 });
