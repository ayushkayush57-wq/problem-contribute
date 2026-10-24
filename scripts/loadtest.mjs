// Realistic-journey load test (autocannon). Run against a locally started API, never production.
// usage: BASE_URL=http://localhost:3100 SLUG=... TRACKING_CODE=... [DURATION=20] [CONNECTIONS=64] node scripts/loadtest.mjs
import autocannon from 'autocannon';

const BASE = process.env.BASE_URL ?? 'http://localhost:3100';
const SLUG = process.env.SLUG;
const CODE = process.env.TRACKING_CODE;
const DURATION = Number(process.env.DURATION ?? 20);
const CONNECTIONS = Number(process.env.CONNECTIONS ?? 64);
const CONSENT_VERSION = Number(process.env.CONSENT_VERSION ?? 1);
if (!SLUG || !CODE) throw new Error('SLUG and TRACKING_CODE are required (see scripts/loadtest-seed.ts)');
if (/prod/i.test(BASE)) throw new Error('refusing to load test a production-looking URL');

let phoneSeq = Math.floor(Math.random() * 1e6);
const phone = () => `9${String(100000000 + (phoneSeq++ % 899999999)).padStart(9, '0')}`;
const json = { 'content-type': 'application/json' };

const scenarios = {
  browse: [
    { method: 'GET', path: '/api/v1/products?pageSize=20' },
    { method: 'GET', path: `/api/v1/products/${SLUG}` },
    { method: 'GET', path: '/api/v1/products?vertical=LOAN&sort=rate_asc' },
  ],
  calculators: [
    { method: 'POST', path: '/api/v1/calculators/emi', headers: json, body: JSON.stringify({ principalMinor: 50_000_000, rateBps: 1150, tenureMonths: 36 }) },
    { method: 'POST', path: '/api/v1/calculators/affordability', headers: json, body: JSON.stringify({ monthlyIncomeMinor: 8_000_000, existingEmiMinor: 500_000, foirPercent: 50, rateBps: 1100, tenureMonths: 60 }) },
  ],
  leadCapture: [
    { method: 'POST', path: '/api/v1/leads', headers: json, setupRequest: (req) => ({ ...req, body: JSON.stringify({ productSlug: SLUG, name: 'Load Test', phone: phone(), city: 'Pune', consents: [{ purpose: 'LEAD_SUBMISSION', version: CONSENT_VERSION, granted: true }] }) }) },
  ],
  trackingRedirect: [{ method: 'GET', path: `/r/${CODE}`, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux) Chrome/120 loadtest' } }],
  // 70% browse, 15% calculators, 10% redirects, 5% lead capture
  mixed: [
    ...Array(14).fill(null).map((_, i) => ({ method: 'GET', path: i % 2 ? `/api/v1/products/${SLUG}` : '/api/v1/products?pageSize=20' })),
    ...Array(3).fill(null).map(() => ({ method: 'POST', path: '/api/v1/calculators/emi', headers: json, body: JSON.stringify({ principalMinor: 50_000_000, rateBps: 1150, tenureMonths: 36 }) })),
    ...Array(2).fill(null).map(() => ({ method: 'GET', path: `/r/${CODE}`, headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux) Chrome/120 loadtest' } })),
    { method: 'POST', path: '/api/v1/leads', headers: json, setupRequest: (req) => ({ ...req, body: JSON.stringify({ productSlug: SLUG, name: 'Load Test', phone: phone(), city: 'Pune', consents: [{ purpose: 'LEAD_SUBMISSION', version: CONSENT_VERSION, granted: true }] }) }) },
  ],
};

async function run(name, requests) {
  const r = await autocannon({ url: BASE, connections: CONNECTIONS, duration: DURATION, requests, timeout: 10 });
  const bad = name === 'trackingRedirect' || name === 'mixed' ? r.non2xx - (r['3xx'] ?? 0) : r.non2xx;
  return {
    scenario: name, connections: CONNECTIONS, durationSec: DURATION,
    requests: r.requests.total, rps: Math.round(r.requests.average), throughputKBps: Math.round(r.throughput.average / 1024),
    latencyMs: { p50: r.latency.p50, p90: r.latency.p90, p97_5: r.latency.p97_5, p99: r.latency.p99, max: r.latency.max },
    errors: r.errors, timeouts: r.timeouts, non2xx: Math.max(0, bad), status: { '2xx': r['2xx'], '3xx': r['3xx'], '4xx': r['4xx'], '5xx': r['5xx'] },
  };
}

const only = process.env.ONLY?.split(',');
const out = [];
for (const [name, reqs] of Object.entries(scenarios)) {
  if (only && !only.includes(name)) continue;
  console.error(`running ${name}...`);
  out.push(await run(name, reqs));
}
console.log(JSON.stringify(out, null, 2));
