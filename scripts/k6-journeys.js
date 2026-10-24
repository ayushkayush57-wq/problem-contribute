// k6 staged-ramp scenario for STAGING (not run in this repository's CI; k6 is not installed in the build environment).
//   k6 run -e BASE_URL=https://staging.example.in -e SLUG=<published-product-slug> -e CONSENT_VERSION=1 scripts/k6-journeys.js
// Journeys mirror the real mix: browse -> compare/calc -> lead. Never point this at production.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const BASE = __ENV.BASE_URL;
const SLUG = __ENV.SLUG;
const CV = Number(__ENV.CONSENT_VERSION || 1);
const errors = new Rate('journey_errors');

export const options = {
  scenarios: {
    ramp: {
      executor: 'ramping-arrival-rate', startRate: 50, timeUnit: '1s', preAllocatedVUs: 500, maxVUs: 5000,
      stages: [
        { target: 500, duration: '3m' },   // normal
        { target: 1500, duration: '5m' },  // peak
        { target: 4000, duration: '30s' }, // sudden burst
        { target: 1500, duration: '3m' },  // recover
        { target: 0, duration: '1m' },
      ],
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:read}': ['p(95)<300', 'p(99)<800'],
    'http_req_duration{kind:write}': ['p(95)<800', 'p(99)<2000'],
    journey_errors: ['rate<0.01'],
  },
};

const json = { headers: { 'Content-Type': 'application/json' } };
let n = 0;

export default function () {
  const roll = Math.random();
  if (roll < 0.7) {
    const r = http.get(`${BASE}/api/v1/products?pageSize=20`, { tags: { kind: 'read' } });
    errors.add(!check(r, { 'list 200': (x) => x.status === 200 }));
    const d = http.get(`${BASE}/api/v1/products/${SLUG}`, { tags: { kind: 'read' } });
    errors.add(!check(d, { 'detail 200': (x) => x.status === 200 }));
  } else if (roll < 0.9) {
    const r = http.post(`${BASE}/api/v1/calculators/emi`, JSON.stringify({ principalMinor: 50000000, rateBps: 1150, tenureMonths: 36 }), { ...json, tags: { kind: 'read' } });
    errors.add(!check(r, { 'emi 200': (x) => x.status === 200 }));
  } else {
    const phone = `9${String(100000000 + ((__VU * 100000 + n++) % 899999999)).padStart(9, '0')}`;
    const r = http.post(`${BASE}/api/v1/leads`, JSON.stringify({ productSlug: SLUG, name: 'K6 Load', phone, city: 'Pune', consents: [{ purpose: 'LEAD_SUBMISSION', version: CV, granted: true }] }), { ...json, tags: { kind: 'write' } });
    errors.add(!check(r, { 'lead 202': (x) => x.status === 202 }));
  }
  sleep(Math.random() * 2);
}
