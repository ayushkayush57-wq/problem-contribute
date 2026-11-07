# SSR / pre-render spike: decision

Time-boxed spike for PRD section 14 ("move public routes to SSR/SSG for SEO and speed; keep admin/portal as SPA").

## Options evaluated
| Option | What it takes | Risk | Verdict |
|---|---|---|---|
| **A. Next.js (or Remix) migration** of the public site | New framework, new routing, rewrite of 15+ pages that use React Router, TanStack Query, react-helmet-async, auth context, the typed `api.ts` clients; a Node runtime in the deploy (today: static nginx + API); split admin/portal vs public builds | High: weeks of work, two build pipelines, auth/cookie/CSP changes (the current CSP is `script-src 'self'`, no inline scripts, which Next hydration payloads violate without nonces), parity regressions, all other agents' pages in flight | Not now. Revisit only if A/B tests show rendering is the bottleneck. |
| **B. Vite SSR (`renderToString` per request)** | Server entry, data prefetch per route, dehydrated Query state, Helmet SSR collection, a Node process behind nginx | Medium-high: every page must be SSR-safe (window/localStorage usage), Node runtime to operate, hydration mismatches with i18n/localStorage | Not now. |
| **C. Build-time pre-render with the existing Chromium/Playwright** (`web/scripts/prerender.mjs`) | A script run after `vite build`: serves `dist/`, opens each public route against the API, saves the rendered DOM as `dist/<route>/index.html`; nginx `try_files $uri $uri/index.html /index.html` | Low: no framework change, no runtime service, falls back to the SPA shell for every route that was not pre-rendered; fails the build loudly if any route fails | **Implemented.** |

## What was implemented (option C)
- `web/scripts/prerender.mjs` (`pnpm prerender --api <url>`): route list from the API's own `sitemap.xml` (query-string URLs skipped) plus `/`, `/loans`, `/calculators`, `/rates`; for each route waits for `main h1`, no skeleton/`aria-busy`, refuses to save a not-found state, strips the cookie dialog, writes `index.html`. Home goes to `index.prerendered.html` so the SPA shell `index.html` (used by `/admin`, `/account`, unknown routes) never contains home content. Non-zero exit if any route fails.
- `web/nginx.conf.template`: `location = /` tries `/index.prerendered.html`; `location /` is `try_files $uri $uri/index.html /index.html`.
- `web/scripts/serve-dist.mjs`: the same lookup rules plus an API proxy and gzip, to measure locally (`--no-prerender` ignores every pre-rendered file so one `dist/` is measured both ways).
- The SPA still boots over the pre-rendered HTML with `createRoot` (it replaces the markup; there is no hydration contract, so no mismatch errors are possible). Crawlers and the first paint get complete HTML including `<title>`, canonical, hreflang, JSON-LD; users get the live app a moment later.

## Measurements
RESULTS_PLACEHOLDER

## Recommendation
- Ship option C behind the existing build: run `pnpm build && pnpm prerender --api $API` in the web image build stage of CI/CD with the API (read-only, seeded or staging) reachable, re-run on a schedule (e.g. every few hours via CI) and after catalogue/CMS publishes so lender, city, rate and glossary pages stay fresh. Pre-rendered HTML is a snapshot: it must never contain personal data (it does not; all pre-rendered routes are public, anonymous views) and stale rates are mitigated by the page's own "updated on" date plus the immediate client re-render with live data.
- Keep it opt-in per environment: if the prerender step fails, deploy the plain SPA (nginx already falls back), do not block releases.
- Move to real SSR (B or A) only if (1) first-load LCP on mobile for pre-rendered pages is still the SEO bottleneck, (2) content freshness needs sub-hour updates at scale (thousands of city/lender pages), or (3) per-locale path URLs (`/hi/...`) are required. The current i18n (`?lang=`), JSON-LD and Seo components are framework-neutral and would be reused.
