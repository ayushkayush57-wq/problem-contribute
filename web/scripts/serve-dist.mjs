#!/usr/bin/env node
/**
 * Minimal static server that mimics web/nginx.conf.template for local measurement (Lighthouse before/after):
 *   try_files $uri $uri/index.html /index.html, `/` -> index.prerendered.html when present, /api|/sitemap.xml|/robots.txt proxied to the API.
 * usage: node scripts/serve-dist.mjs --port 4000 --api http://127.0.0.1:3605 [--no-prerender]
 * `--no-prerender` ignores every pre-rendered file (pure SPA shell) so the same dist can be measured both ways.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i > -1 ? process.argv[i + 1] : d; };
const PORT = Number(arg('port', '4000'));
const API = arg('api', 'http://127.0.0.1:3000').replace(/\/$/, '');
const DIST = join(process.cwd(), arg('dist', 'dist'));
const SPA_ONLY = process.argv.includes('--no-prerender');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.json': 'application/json', '.webp': 'image/webp', '.jpg': 'image/jpeg' };
const isFile = (p) => stat(p).then((s) => s.isFile()).catch(() => false);

createServer(async (req, res) => {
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
  // Same order as nginx: the prerendered volume (dist/prerendered) first, then the legacy in-place files, then the SPA shell.
  const candidates = url.pathname === '/'
    ? [...(SPA_ONLY ? [] : ['prerendered/index.html', 'index.prerendered.html']), 'index.html']
    : [...(SPA_ONLY ? [] : [join('prerendered', rel, 'index.html')]), rel, ...(SPA_ONLY ? [] : [join(rel, 'index.html')]), 'index.html'];
  let file = join(DIST, 'index.html');
  for (const c of candidates) { const f = join(DIST, c); if (await isFile(f)) { file = f; break; } }
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  const body = await readFile(file);
  const compressible = /html|javascript|css|json|svg/.test(type);
  const acceptsGzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const headers = { 'content-type': type, 'cache-control': file.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
  if (compressible && acceptsGzip) { res.writeHead(200, { ...headers, 'content-encoding': 'gzip', vary: 'Accept-Encoding' }); res.end(gzipSync(body)); } else { res.writeHead(200, headers); res.end(body); }
}).listen(PORT, '127.0.0.1', () => console.log(`serving ${DIST} on http://127.0.0.1:${PORT} (${SPA_ONLY ? 'SPA only' : 'with pre-rendered files'})`));
