import { expect, type Page, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

export const WIDTHS = [{ name: 'phone-320', width: 320, height: 640 }, { name: 'tablet-768', width: 768, height: 1024 }, { name: 'desktop-1280', width: 1280, height: 800 }];
const SHOTS = resolve(import.meta.dirname, '../../docs/screenshots');

export interface Visit { path: string; name: string; /** API statuses that are expected on this page, e.g. 403 for a permission-limited widget */ allow?: number[]; /** text that must be visible, proving real data/empty state rendered */ expect?: RegExp }

/** Visits a route at three widths, failing on page errors, unexpected API failures and horizontal overflow. Saves screenshots. */
export async function crawl(page: Page, role: string, visits: Visit[], widths = WIDTHS) {
  mkdirSync(resolve(SHOTS, role), { recursive: true });
  const problems: string[] = [];
  let current: Visit | null = null; let allow: number[] = [];
  page.on('pageerror', (e) => problems.push(`[${current?.path}] pageerror: ${e.message.slice(0, 160)}`));
  page.on('response', (r) => {
    const u = r.url(); if (!u.includes('/api/v1/')) return;
    if (r.status() >= 400 && !allow.includes(r.status()) && !(r.status() === 401 && u.includes('/auth/refresh'))) problems.push(`[${current?.path}] ${r.request().method()} ${u.replace(/^.*\/api\/v1/, '')} -> ${r.status()}`);
  });
  for (const w of widths) {
    await page.setViewportSize({ width: w.width, height: w.height });
    for (const v of visits) {
      current = v; allow = v.allow ?? [];
      await test.step(`${role} ${w.name} ${v.path}`, async () => {
        await page.goto(v.path); await page.waitForLoadState('networkidle');
        await expect(page.locator('main, #root').first()).toBeVisible();
        const text = (await page.locator('body').innerText()).trim();
        if (text.length < 20) problems.push(`[${v.path}] blank page`);
        if (v.expect && !v.expect.test(text)) problems.push(`[${v.path}] missing ${v.expect}`);
        if (/Something went wrong|Unhandled|undefined|\[object Object\]|NaN/.test(text)) problems.push(`[${v.path}] suspicious text: ${(text.match(/Something went wrong|Unhandled|undefined|\[object Object\]|NaN/) ?? [])[0]}`);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        if (over > 1) problems.push(`[${v.path}] horizontal overflow ${over}px at ${w.width}px`);
        await page.screenshot({ path: resolve(SHOTS, role, `${w.name}-${v.name}.png`), fullPage: false });
      });
    }
  }
  expect(problems, problems.join('\n')).toEqual([]);
}
