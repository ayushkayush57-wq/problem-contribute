#!/usr/bin/env node
/**
 * Build-time pre-render (SPIKE, see docs/ssr-decision.md).
 *
 * Serves the built `dist/` with an /api proxy to a running API, opens each public route in headless Chromium
 * (the Playwright already used for e2e), waits until the page has real content (no skeleton) and writes the
 * rendered DOM to `dist/<route>/index.html`. nginx then serves these files first (`try_files $uri $uri/index.html /index.html`),
 * so crawlers and first paint get complete HTML, and the SPA still boots normally on top (it re-renders; no hydration contract).
 *
 * Usage: node scripts/prerender.mjs --site https://www.example.com --api http://127.0.0.1:3605 [--dist dist] [--limit 200] [--routes /,/lenders]
 * Routes default to the API's sitemap.xml (paths without query strings) plus a few static hubs.
 * Exit code is non-zero if ANY route fails, so a CI build never ships a half-rendered set.
 */
import { createServer } from 'node:http';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize } from 'node:path';
import { chromium } from '@playwright/test';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const API = arg('api', 'http://127.0.0.1:3000').replace(/\/$/, '');
const DIST = join(process.cwd(), arg('dist', 'dist'));
const LIMIT = Number(arg('limit', '200'));
// With --out <name> pages are written under dist/<name>/ instead of over the SPA files. The nginx image then serves
// /<name>/... first, so the prerendered set can live on a volume and be refreshed without rebuilding the image.
const OUT_NAME = arg('out', '');
// Public origin that canonical/og:url/hreflang must carry (the page builds them from window.location.origin, which here is a temporary local port).
const SITE = (arg('site', process.env.PRERENDER_SITE_URL ?? '')).replace(/\/$/, '');
if (!/^https?:\/\/[^/]+$/.test(SITE)) { console.error('Set --site https://your.domain (or PRERENDER_SITE_URL): canonical URLs must not point at the temporary prerender server.'); process.exit(2); }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg' };

const exists = (p) => stat(p).then((s) => s.isFile()).catch(() => false);

function startServer() {
  return new Promise((resolve) => {
    const srv = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (url.pathname.startsWith('/api/') || url.pathname === '/sitemap.xml' || url.pathname === '/robots.txt') {
        try {
          const r = await fetch(API + req.url, { method: req.method, headers: { accept: req.headers.accept ?? '*/*' } });
          res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
          res.end(Buffer.from(await r.arrayBuffer()));
        } catch { res.writeHead(502); res.end(); }
        return;
      }
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
      let file = join(DIST, rel);
      if (!(await exists(file))) file = join(DIST, 'index.html'); // SPA fallback (never the prerendered output of another route)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(await readFile(file));
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function routesFromSitemap() {
  const xml = await (await fetch(`${API}/sitemap.xml`)).text();
  const paths = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => { try { return new URL(m[1].replace(/&amp;/g, '&')); } catch { return null; } })
    .filter(Boolean).filter((u) => !u.search).map((u) => u.pathname.replace(/\/$/, '') || '/');
  return paths;
}

const only = arg('routes', '');
const srv = await startServer();
const origin = `http://127.0.0.1:${srv.address().port}`;
const routes = [...new Set(only ? only.split(',') : ['/', '/loans', '/calculators', '/rates', '/lenders', '/glossary', '/learn', ...(await routesFromSitemap())])].slice(0, LIMIT);
const browser = await chromium.launch();
let failed = 0;
const t0 = Date.now();
for (const route of routes) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  try {
    await page.goto(origin + route, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('main h1', { timeout: 15_000 });
    await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]') && !document.querySelector('main .skeleton'), null, { timeout: 15_000 });
    const notFound = await page.evaluate(() => /not found|could not find/i.test(document.querySelector('main h1')?.textContent ?? '') || document.title.toLowerCase().includes('not found'));
    if (notFound) throw new Error('rendered a not-found state');
    // The static shell has its own <title>; Helmet adds the page's. Keep exactly one (the page's) so crawlers never see two.
    await page.evaluate(() => {
      const titles = [...document.head.querySelectorAll('title')];
      if (titles.length > 1) {
        const shell = titles.find((t) => t.textContent === 'Fincaploan — Simple. Secure. Your Loan.');
        if (shell && titles.some((t) => t !== shell)) shell.remove();
        else titles.slice(1).forEach((t) => t.remove());
      }
    });
    // Strip the cookie dialog so the static HTML never claims a consent choice has been shown or made.
    await page.evaluate(() => document.querySelector('[role="dialog"][aria-labelledby="cc-title"]')?.remove());
    // Vite's lazy-chunk preloads are injected with absolute URLs of the temporary prerender origin; make every one root-relative.
    const html = ('<!doctype html>\n' + (await page.evaluate(() => document.documentElement.outerHTML))).split(`${origin}/assets/`).join('/assets/').split(origin).join(SITE);
    const base = OUT_NAME ? join(DIST, OUT_NAME) : DIST;
    const out = join(base, route === '/' ? 'index.html' : join(route, 'index.html'));
    if (route === '/' && !OUT_NAME) await writeFile(join(DIST, 'index.prerendered.html'), html); // keep index.html as the SPA shell for fallback
    else { await mkdir(dirname(out), { recursive: true }); await writeFile(out, html); }
    console.log(`ok   ${route} (${(html.length / 1024).toFixed(0)} KB)`);
  } catch (e) {
    failed++;
    console.error(`FAIL ${route}: ${e instanceof Error ? e.message : e}`);
  } finally { await ctx.close(); }
}
await browser.close();
srv.close();
console.log(`${routes.length - failed}/${routes.length} routes pre-rendered in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
process.exit(failed ? 1 : 0);
