# Production readiness report

Scope: Fincaploan backend (`/`) and web app (`web/`). Every number below comes from a command run in this work; raw logs are in `docs/test-runs/`. Anything not run is listed under "Not verified". **Verdict: not production-ready until the items under "Blockers" are done.** The application itself is functionally complete and well tested in a local, simulator-backed environment.

## 1. Test results (actual)
| # | Check | Command | Result |
|---|---|---|---|
| 1 | Web typecheck | `cd web && pnpm typecheck` | exit 0 |
| 2 | Web lint | `pnpm lint` | exit 0 |
| 3 | Web unit tests | `pnpm test` | 22 files, **152 passed**, 0 failed |
| 4 | Web production build | `pnpm build` | exit 0 |
| 5 | Backend typecheck / lint / format | `pnpm typecheck`, `pnpm lint`, `pnpm format:check` | all exit 0 |
| 6 | Backend unit tests | `pnpm test` | 5 suites, **48 passed** |
| 7 | Backend E2E (real Postgres) | `pnpm test:e2e` | 18 suites, **282 passed, 1 failed** (283). The failure is `recovery › MFA reset`, an open policy decision, see §6 |
| 8 | Browser E2E (Playwright, real API) | `pnpm test:e2e` in `web` (desktop + mobile projects) | `pnpm test:e2e:all` (hermetic: 4 fresh stacks, own DB/API+worker/Vite each): **core 38/38**, flows-content **10/10** (after fixing one data-dependent assertion in the spec; first run 9/10), flows-crm **6/6**, flows-money **11/11** = **65 passed, 0 failed**. After the last two UI layout fixes (CLS) the public specs were re-run: a11y + crawl-public + public-and-customer **26/26**. Logs: `docs/test-runs/pw-*.log` |
| 9 | Accessibility (axe WCAG 2.0/2.1 A+AA, serious/critical) | `web/e2e/a11y.spec.ts` | 11 pages, 0 violations at the end (earlier run found 3 issues, fixed) |
| 10 | Dependency audit (prod) | `pnpm audit --prod --audit-level moderate` (root and web) | "No known vulnerabilities". It initially failed with 2 high advisories (multer, body-parser), fixed |
| 11 | Lighthouse (production build via `vite preview`, simulated mobile throttling) | `lighthouse@12` | see §4 |
| 12 | Load test (single node, local) | `scripts/loadtest-run.sh` | see `docs/capacity-report.md` |

Flaky/diagnosed failures (none hidden): admin import spec failed once because a stale duplicate dev API had no worker (environment, not app); two spec bugs of mine (non-unique locators, wrong status expectation) were fixed in the specs with the reason recorded; a TOTP time-step boundary race in the login helper is handled by retrying with the next window's code. No assertion was relaxed to pass.

## 2. What the browser tests cover (≈ real UI → real API)
- **Public:** catalog filters, detail (loan/insurance), compare, 5 calculators via backend, enquiry with consent + idempotency, CMS pages + redirects, 3 widths each (320/768/1280) for ~26 routes.
- **Customer:** OTP login, account pages, saved products, support ticket loop, profile/consents/privacy/notification preferences, applications with document upload (valid PDF accepted, wrong types refused), cross-customer isolation, logout-all.
- **Admin:** product lifecycle (two admins, step-up, public visibility, archive); partner + insurance CSV imports (validation report, duplicates/invalid/formula rows, uploader refused, second admin commits); CMS 3-person publishing; FAQs, authors, redirects, media, consent texts; users/roles with a permission-limited login; settings with 202 approval; exports (PII masking, formula neutralising); teams/routing/notifications; leads (assign, notes, follow-ups, bulk, reveal-contact audited, partner submit); applications (info requests, signed download, document review); partners (create → contract → approve → integration → suspend → catalog effect); audit chain verify.
- **Growth/money:** campaign lifecycle, participants, content approval, publisher reject/suspend/terminate, `/r/:code` redirect → enquiry → signed partner webhooks → conversion → commission (exact paise) → reversal, rules and ledger adjustments via maker-checker, payouts end to end including reject/cancel and the payment webhook (bad signature/stale/replay refused), finance totals equal to the ledger.
- **Affiliate portal:** registration, approval, links + QR, content, commissions, payout profile (wrong password keeps the session), change password, forgot/reset password.

Runtime route coverage (`docs/api-runtime-coverage.md`, from the API request logs of the four final stacks): **230 of 265 routes answered browser/E2E traffic with a 2xx/3xx**, 3 only with expected 4xx, **32 never hit** (infra/health/metrics/sitemap/robots/premium(501), product PATCH/enable/disable/duplicate/revise from the UI, category create/update, partner reject/PATCH/deactivate, import retry-failed/rollback/errors.csv, lead-workflow PUT, retention run, reports backfill, attribution routes, reset-mfa, payout retry-dispatch, privacy reject, portal link QR/delete, saved-product delete, roles/:id, notification-logs). Those are verified only by the backend e2e suite (282 tests) or not at all.

## 3. API contract audit (Phase D)
- Route registry (decorator metadata): 265 routes. `docs/api-integration-matrix.md`: 254 integrated (call site found in source), 11 excluded with reasons, 0 undetected. "Integrated" is a source scan; it is not a contract proof. Proof comes from three layers: backend e2e (282 passing tests incl. 37 security-audit tests), the runtime coverage report, and TypeScript types mirroring the DTOs extracted from the controllers (`docs/_parts/A..D`).
- Excluded routes, individually: webhooks (2: server-to-server HMAC; exercised by the money specs with signed requests, not by browser code), `health/live|ready`, `/metrics` (infra), `/sitemap.xml` and `/robots.txt` (served by the API at the site root; resolved by proxy), `/r/:code` (**tested as a browser-visible redirect**), `files/:token` and `media/:id` (consumed as plain URLs), `calculators/premium` (backend intentionally 501).
- Gaps closed (necessary for real journeys): public `GET /categories`, public `GET /content` listing, admin `GET /campaigns/:id/links`, admin `GET /payout-profiles/:publisherId`, plus `GET /admin/me`. Each has permission rules, tests, OpenAPI and UI.
- Security audit: `docs/security/SECURITY_REVIEW.md` (SA-1..SA-4 fixed with tests; cross-tenant access, step-up on all 46 step-up routes, session revocation, uploads, CMS XSS, open redirects, log hygiene, audit chain all held).

## 4. Performance
Lighthouse (mobile = simulated slow 4G + 4× CPU; desktop preset; served by `vite preview`, which does **not** gzip, so production numbers should be better):
| Page | Mobile Perf (before → after fonts/CLS fixes) | Desktop Perf | A11y / Best practices / SEO |
|---|---|---|---|
| Home | 61 → **75** (LCP 4.2 s, CLS 0) | 90 → **99** (CLS 0.001) | 100 / 100 / 100 |
| Product detail | 53 → **70** (LCP 4.9 s, CLS 0.35 → 0) | 78 → **98** (CLS 0.002) | 100 / 100 / 100 |
| Loans list | 69 → 68 (LCP 4.1 s, CLS 0.13, not fixed) | 98 | 99 / 100 / 100 |
| EMI calculator | 65 → 69 (LCP 5.3 s; measured before the final CLS change) | 98 | 100 / 100 / 100 |
The 90+ mobile target is **not met** (66-75). Mobile LCP is still ≈ 4-5 s; remaining levers are CDN + gzip/brotli (config written in `web/nginx.conf.template`, not run) and trimming ≈ 140 KB of unused JS. Bundle: initial chunks vendor-react 304 KB, vendor-ui 272 KB, vendor-data 208 KB (uncompressed), admin and charts lazy-loaded.
Load: see `docs/capacity-report.md` (one node, 64 connections, ≈ 1.3k req/s browse, ≈ 200 lead writes/s, 0 errors). **100,000 concurrent users is not verified and cannot be claimed.**

## 5. Blockers before production
1. **SMS provider:** customer OTP login returns 503 in production until `SMS_PROVIDER=msg91` is configured with a real key and DLT template. The MSG91 adapter was only tested against a mocked HTTP layer.
2. **Email provider** for password reset/notifications: only the simulator exists unless configured (see `INTEGRATIONS.md`).
3. **Real lender/insurer adapters:** only simulators exist; lead submission to partners is simulated.
4. **Payout provider:** payouts progress only through the (verified) webhook contract; no real payment provider is connected.
5. **Decide the open policy items** in §6 and review the lead-to-customer linking change.
6. **Infrastructure:** TLS, same-origin proxy (nginx image written but never built: no Docker on this machine), Redis, managed Postgres + pooler, worker process, backups, monitoring, CDN. Staging load test (k6 script exists, not run).
7. Legal content: consent texts are dev placeholders; privacy/terms/about pages need real CMS content (the SPA shows "coming soon" rather than inventing text).

## 6. Open items / risks
- **MFA reset rule** (`resetMfa`): see `docs/frontend-gaps-and-backend-changes.md` → Open decisions.
- Lead-to-customer linking at creation (new): review for the pollution scenario described there.
- Public cache lag up to 60 s (browser) / 300 s (CDN) after unpublish.
- Account-enumeration oracles (register 409, reset timing) accepted by the audit.
- XLSX not supported by design (see below); the backend accepts CSV only.
- The backend e2e runner does not exit by itself (open handle), worked around with `--forceExit`.

## 7. Spreadsheet import (Phase E)
Three kinds: `PARTNERS`, `PRODUCTS`, `INSURANCE_PRODUCTS` (new: 30 columns derived from the real schema, category-aware, min≤max checks, https URLs, formula-injection rejection, duplicate detection, `attr_<key>` columns for category attributes, DRAFT creation through the products service, second-person commit, retry-failed, rollback, `errors.csv` now includes the original cells, import history with uploader and audit trail). XLSX was **not** added: `xlsx` (SheetJS npm) has unpatched advisories and `exceljs` pulls a moderate-advisory `uuid`; assessment in `docs/frontend-security-review.md`. Excel/LibreOffice users export CSV (UTF-8).

## 8. Not verified
Live SMS/email/lender/payment providers; real devices and Safari/Firefox (Chromium only); screenshots for most pages were captured but only a handful were visually inspected by me; nginx container; k6; any environment other than one laptop; Lighthouse on logged-in pages; retention purge execution; several rarely used routes (see "never hit" list).

## 9. Commands
```bash
# one-time (repo root)
pnpm install && cp .env.example .env     # set JWT_SECRET, ENCRYPTION_KEY
pnpm dev:db && pnpm prisma migrate deploy && pnpm seed:rbac && pnpm seed:dev && pnpm seed:dev-catalog
# run
WORKER_ENABLED=true LOG_LEVEL=debug pnpm start:dev                      # API (:3000); worker needed for imports/jobs
cd web && pnpm install --ignore-workspace && API_PROXY=http://localhost:3000 pnpm dev   # SPA :3001
# verify
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e && pnpm audit --prod --audit-level moderate
cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm audit --prod && node scripts/api-coverage.mjs
# isolated browser E2E stack (own DB/API/worker/Vite)
export PAYMENTS_WEBHOOK_SECRET='<32+ chars>'; eval "$(web/scripts/e2e-stack.sh x 3431 3441)" && (cd web && pnpm test:e2e) ; web/scripts/e2e-stack.sh stop x
```
