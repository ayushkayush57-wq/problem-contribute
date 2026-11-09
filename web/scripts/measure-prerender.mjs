#!/usr/bin/env node
/**
 * Compares the pre-rendered and SPA-only builds served by scripts/serve-dist.mjs (run it twice: one with and one with
 * --no-prerender). Reports raw-HTML words/h1/title count (what a crawler sees without JS), first contentful paint, console errors
 * while the SPA boots over the static HTML. Lighthouse is not a dependency; this is the honest proxy available offline.
 * usage: node scripts/measure-prerender.mjs --pre 3644 --spa 3654
 */
import { chromium } from '@playwright/test';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const modes = [['prerendered', arg('pre', '3644')], ['spa-only', arg('spa', '3654')]];
const paths = (arg('paths', '/,/loans,/glossary/emi,/lenders,/rates,/learn')).split(',');
const b = await chromium.launch();
for (const [mode, port] of modes) for (const path of paths) {
  const raw = await (await fetch(`http://127.0.0.1:${port}${path}`)).text();
  const words = raw.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
  const ctx = await b.newContext();
  const p = await ctx.newPage();
  const errs = [];
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 100)));
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 100)));
  await p.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'networkidle' });
  await p.waitForSelector('main h1', { state: 'attached', timeout: 60000 });
  const fcp = await p.evaluate(() => Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1));
  console.log(`${mode.padEnd(12)} ${path.padEnd(14)} rawWords=${String(words).padEnd(5)} h1InRaw=${/<h1/.test(raw)} titles=${(raw.match(/<title/g) || []).length} FCP=${fcp}ms errors=${JSON.stringify(errs)}`);
  await ctx.close();
}
await b.close();
