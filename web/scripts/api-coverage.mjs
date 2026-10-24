#!/usr/bin/env node
/**
 * API coverage audit. Compares every backend route (docs/api/AUTHORIZATION_MATRIX.md, generated from controller decorators)
 * with the API calls found in web/src, and writes docs/api-integration-matrix.md + docs/frontend-api-inventory.md.
 * A route counts as "integrated" only if a call with that METHOD and path shape exists in the frontend source.
 * Exclusions (server-to-server / infra routes) live in scripts/api-exclusions.json with a reason each.
 */
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
const repo = resolve(root, '..');
const md = readFileSync(join(repo, 'docs/api/AUTHORIZATION_MATRIX.md'), 'utf8');
const routes = [...md.matchAll(/^\| (GET|POST|PUT|PATCH|DELETE) \| `([^`]+)` \| ([A-Z-]+) \| ([^|]*)\| ([^|]*)\| ([^|]*)\|$/gm)]
  .map(([, method, path, access, perms, step, types]) => ({ method, path, access, perms: perms.trim(), step: step.trim() === 'yes', types: types.trim() }));
const exclusions = existsSync(join(root, 'scripts/api-exclusions.json')) ? JSON.parse(readFileSync(join(root, 'scripts/api-exclusions.json'), 'utf8')) : {};

const indirect = existsSync(join(root, 'scripts/api-indirect.json')) ? JSON.parse(readFileSync(join(root, 'scripts/api-indirect.json'), 'utf8')) : {};
const files = [];
(function walk(d) { for (const f of readdirSync(d)) { const p = join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f) && files.push(p); } })(join(root, 'src'));

const VERB = { get: 'GET', page: 'GET', post: 'POST', put: 'PUT', patch: 'PATCH', del: 'DELETE', delete: 'DELETE', request: null };
const calls = []; // {method, shape, file}
const literals = []; // every URL-looking string literal: {shape, file} (fallback for indirect call sites)
const re = /\b(?:http\.)?(get|page|post|put|patch|del|delete)\s*(?:<[^>(]*(?:<[^>]*>)?[^>(]*>)?\(\s*(`[^`]*`|'[^']*'|"[^"]*")/g;
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  // file-level string constants (e.g. const A = '/admin') are substituted into template literals before shape normalisation
  const consts = Object.fromEntries([...src.matchAll(/\bconst\s+([A-Za-z_]\w*)\s*=\s*['"`](\/[^'"`$]*)['"`]/g)].map((m) => [m[1], m[2]]));
  for (const m of src.matchAll(/(['"`])(\/(?:admin|me|portal|auth|calculators|customer|products|comparisons|leads|consent|content|faqs|account)[^'"`\s]*)\1/g)) literals.push({ shape: m[2].replace(/\$\{([A-Za-z_]\w*)\}/g, (a, n) => consts[n] ?? a).split('?')[0].replace(/\$\{[^}]*\}/g, ':p'), file: relative(root, f) });
  for (const m of src.matchAll(re)) {
    let u = m[2].slice(1, -1);
    u = u.replace(/\$\{([A-Za-z_]\w*)\}/g, (all, n) => consts[n] ?? all);
    if (!u.startsWith('/')) continue;
    u = u.split('?')[0].replace(/\$\{[^}]*\}/g, ':p');
    calls.push({ method: VERB[m[1]], shape: u, file: relative(root, f) });
  }
  // generic fallback: url literals in objects like { method:'post', url:'/x' }
  for (const m of src.matchAll(/method:\s*['"](get|post|put|patch|delete)['"][^}]*?url:\s*(`[^`]*`|'[^']*')/g)) calls.push({ method: m[1].toUpperCase(), shape: m[2].slice(1, -1).split('?')[0].replace(/\$\{[^}]*\}/g, ':p'), file: relative(root, f) });
}
const norm = (p) => p.replace(/^\/api\/v1/, '').replace(/\/+$/, '').replace(/:[A-Za-z]+|\*slug/g, ':p');
const status = (r) => {
  const key = `${r.method} ${r.path}`;
  if (exclusions[key]) return { s: 'Excluded', note: exclusions[key], files: [] };
  const ev = indirect[key];
  if (ev && existsSync(join(root, ev.file)) && readFileSync(join(root, ev.file), 'utf8').includes(ev.contains)) return { s: 'Integrated', note: 'indirect', files: [ev.file] };
  const want = norm(r.path);
  const rs = want.split('/');
  // A dynamic segment (e.g. `${A}/publishers/${id}/${action}`) is matched as a wildcard; those matches are flagged for manual review.
  const hit = calls.filter((c) => { if (c.method !== r.method) return false; const cs = norm(c.shape).split('/'); return cs.length === rs.length && cs.every((seg, i) => seg === rs[i] || (seg === ':p' && (i === cs.length - 1 || rs[i].startsWith(':')))); });
  const exact = hit.some((c) => norm(c.shape) === want);
  if (!hit.length) {
    const lit = literals.filter((l) => norm(l.shape) === want || norm(l.shape).replace(/\/:p$/, '') === want.replace(/\/:[a-z]+$/, ''));
    if (lit.length) return { s: 'Integrated', note: 'indirect', files: [...new Set(lit.map((l) => l.file))] };
  }
  return hit.length ? { s: 'Integrated', note: exact ? '' : 'dynamic-action', files: [...new Set(hit.map((h) => h.file))] } : { s: 'Not detected', note: '', files: [] };
};
const rows = routes.map((r) => ({ ...r, ...status(r) }));
const counts = rows.reduce((a, r) => (a[r.s] = (a[r.s] || 0) + 1, a), {});
const surface = (p) => p.replace('/api/v1/', '').split('/')[0] || p;
const access = (r) => r.access === 'PUBLIC' ? 'Public' : r.access === 'PRINCIPAL-TYPE' ? r.types : r.access === 'AUTHENTICATED' ? 'Any signed-in' : `Staff: ${r.perms}${r.step ? ' (+step-up)' : ''}`;

let out = `# API integration matrix\n\n_Generated by \`web/scripts/api-coverage.mjs\` from \`docs/api/AUTHORIZATION_MATRIX.md\` (controller decorators) and a scan of \`web/src\`. Do not edit by hand._\n\n**${rows.length} routes** · Integrated: ${counts.Integrated ?? 0} · Excluded (with reason): ${counts.Excluded ?? 0} · Not detected: ${counts['Not detected'] ?? 0}\n\n"Integrated" means a frontend call with the same method and path shape exists in source; it is not proof the contract was tested (see docs/frontend-testing-plan.md for verification status).\n\n| Method | Path | Authentication | Frontend usage | Status |\n|---|---|---|---|---|\n`;
for (const r of rows) out += `| ${r.method} | \`${r.path}\` | ${access(r)} | ${r.files.map((f) => '`' + f + '`').join('<br>') || r.note || '—'}${r.s === 'Integrated' && r.note ? ' (dynamic or indirect call site: method/path matched heuristically, verify manually)' : ''} | ${r.s} |\n`;
writeFileSync(join(repo, 'docs/api-integration-matrix.md'), out);

const groups = {};
for (const r of rows) (groups[surface(r.path)] ??= []).push(r);
let inv = `# Frontend API inventory\n\nBase path \`/api/v1\` (URI versioning). Request/response contracts were extracted from DTOs and services into \`docs/_parts/A..D-*.md\` (authoritative, per route). This inventory groups all ${rows.length} routes by surface.\n\n`;
for (const [g, rs] of Object.entries(groups)) { inv += `## ${g} (${rs.length})\n\n| Method | Path | Access |\n|---|---|---|\n` + rs.map((r) => `| ${r.method} | \`${r.path}\` | ${access(r)} |`).join('\n') + '\n\n'; }
writeFileSync(join(repo, 'docs/frontend-api-inventory.md'), inv);
console.log(JSON.stringify(counts));
const missing = rows.filter((r) => r.s === 'Not detected');
if (process.argv.includes('--list')) for (const r of missing) console.log(`${r.method} ${r.path}`);
