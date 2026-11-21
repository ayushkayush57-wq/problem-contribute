# Frontend deployment

The SPA is a static build served by nginx; `/api`, `/r`, `/sitemap.xml` and `/robots.txt` are reverse-proxied to the API **on the same origin**. This is required: the refresh cookie is `SameSite=Strict; Path=/api/v1/auth` and the tracking links are `PUBLIC_BASE_URL/r/<code>`.

## Environment
| Variable (browser, build time) | Meaning |
|---|---|
| `VITE_API_BASE_URL` | Empty = same-origin `/api` (recommended). Set only if the API is on another origin of the **same site**. |
| `VITE_SITE_URL` | Public site URL (canonical links). |
| `VITE_ENV_LABEL` | Shown in the admin header for non-production environments. |
`VITE_*` values are public. Never put secrets in them. API-side variables (`CORS_ORIGINS`, `PUBLIC_BASE_URL`, `TRUST_PROXY`, …) are in `ENVIRONMENT_VARIABLES.md`; `PUBLIC_BASE_URL` must be the SPA's public https origin and `CORS_ORIGINS` must list it.

## Local development
```bash
pnpm install && cp .env.example .env            # repo root: JWT_SECRET, ENCRYPTION_KEY
pnpm dev:db                                      # embedded Postgres (or docker compose up -d postgres)
pnpm prisma migrate deploy && pnpm seed:rbac && pnpm seed:dev && pnpm seed:dev-catalog
ADMIN_EMAIL=you@example.com ADMIN_NAME=You ADMIN_PASSWORD='long-unique-password' pnpm create-admin
WORKER_ENABLED=true PORT=3100 LOG_LEVEL=debug pnpm start:dev   # worker needed for import validation; debug logs print dev OTPs
cd web && pnpm install --ignore-workspace && API_PROXY=http://localhost:3100 pnpm dev   # http://localhost:3001
```
Staff sign-in enrols an authenticator (TOTP) on first login. Customer OTPs appear in the API log (`SMS to ***NNNN (simulator)`), development only.

## Build & container
```bash
cd web && pnpm build                                  # type-checks, then vite build → dist/
docker build -t fincaploan-web ./web --build-arg VITE_SITE_URL=https://www.example.com
docker run -p 8080:8080 -e API_UPSTREAM=http://api:3000 fincaploan-web
```
`web/nginx.conf.template` sets CSP (self + Google Fonts), nosniff, frame-deny, referrer and permissions policies, immutable caching for `/assets`, SPA fallback, and `client_max_body_size 6m` for uploads. Serve over HTTPS (the API sets `Secure` cookies and HSTS in production). Do not publish `dist/**/*.map` publicly.

## CI
`.github/workflows/ci.yml` gained a `web` job: install, typecheck, lint, unit tests, build, API-coverage audit, `pnpm audit --prod`. The existing `deploy.yml` was **not** modified and nothing was deployed. E2E (`pnpm test:e2e`) needs a running API with the worker, debug logging and relaxed auth throttles (`THROTTLE_LOGIN_PER_MINUTE=1000`); it is run locally, not in CI.

## Verification checklist after deploy
`/` loads; `GET /api/v1/health/ready`; product list; EMI calculator; test enquiry with consent; `/admin/login` (TOTP); `/r/<code>` redirects; `/sitemap.xml` and `/robots.txt` resolve at the site origin; admin **System** page shows production readiness.

## Production dependencies you must provide
- **SMS for customer OTP:** `SMS_PROVIDER=msg91` plus `MSG91_AUTH_KEY` (or `_FILE`), `MSG91_OTP_TEMPLATE_ID` (DLT-approved) and the other `MSG91_*` variables in `ENVIRONMENT_VARIABLES.md`. The process refuses to start in production with `SMS_PROVIDER=simulator`. The MSG91 adapter has only been tested against a mocked HTTP layer; test with real credentials before launch.
- **Worker:** run `node dist/worker.js` (or `WORKER_ENABLED=true` on one node). Without it imports never validate, clicks/leads are not processed and payouts do not progress.
- **Redis** (`REDIS_URL`) for shared rate limiting when running more than one API replica.
- **Email provider** for password reset and notifications (only the simulator exists unless configured; see `INTEGRATIONS.md`).
- **CDN / caching** in front of public GET routes (see `docs/capacity-report.md`).

## Running E2E against a local stack
```bash
# API (own process, worker on, debug logs print dev OTPs; relaxed throttles are for tests only)
THROTTLE_LOGIN_PER_MINUTE=1000 THROTTLE_DEFAULT_PER_MINUTE=5000 THROTTLE_LEAD_PER_MINUTE=1000 WORKER_ENABLED=true LOG_LEVEL=debug PORT=3400 node dist/main.js > api.log
cd web && API_PROXY=http://localhost:3400 pnpm exec vite --port 3002 &
E2E_API_URL=http://localhost:3400/api/v1 E2E_BASE_URL=http://localhost:3002 E2E_API_LOG=$PWD/../api.log pnpm test:e2e
```

## Prerendering (what search engines receive)

The public site is a client-rendered SPA. Without prerendering, a crawler's first response is an empty shell: measured with
the SEO tool against the built site, **all 172 registered pages were reported as `empty_shell` (172 critical)**. With the prerendered
set served first, the same crawl reported 0 critical, 98 warnings and 54 notes (real title, meta description, canonical, H1 and
body text on product, category, lender and city pages).

How it is wired:
- `web/scripts/prerender.mjs --out prerendered` renders each route from the API's sitemap in headless Chromium and writes it under `dist/prerendered/`.
- `web/scripts/prerender-publish.sh <volume>` writes a timestamped set, swaps a `live` link to it atomically, keeps the previous set if prerendering fails, and prunes to five sets.
- `web/nginx.conf.template` serves `/prerendered/live<path>/index.html` first and falls back to the SPA shell. `/prerendered/` itself is not reachable from outside.
- `web/Dockerfile.prerender` is a one-shot job that builds, prerenders and publishes to a volume mounted in the web container at `/usr/share/nginx/html/prerendered`.
- `web/scripts/serve-dist.mjs` applies the same lookup order locally.

Decision: **prerender on a schedule, not server-side rendering per request.** The trade-off, stated plainly: a product or article added since the last run has no prerendered file and is served as the SPA shell until the next run, so schedule the job (nightly at minimum) and run it after bulk catalogue changes. Moving to real SSR is the answer if that window matters (`docs/ssr-decision.md`).

Not verified here: `Dockerfile.prerender` and the compose wiring were not built or run; the prerender script, the publish script's logic, the nginx lookup order (via `serve-dist.mjs`) and the crawl results above were run locally.
