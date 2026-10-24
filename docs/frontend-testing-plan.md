# Frontend testing plan

| Layer | Tooling | What | Where |
|---|---|---|---|
| Unit | Vitest | formatting (paise/bps/dates/CSV-safety), calculators input conversion, compare diffing, import CSV preview parser, lead zod schema + phone normalisation, UTM/link-expiry rules, transition helpers (lead/publisher/campaign/payout), publish-readiness checker | `src/**/*.test.ts(x)` |
| Component | Vitest + Testing Library | route guards (anonymous → login, wrong principal type, missing permission → Forbidden), step-up modal flow, ConfirmDialog reason gating, DataTable states | `src/**/*.test.tsx` |
| API coverage | `scripts/api-coverage.mjs` | every backend route classified Integrated / Excluded(reason) / Not detected → `docs/api-integration-matrix.md` | CI `web` job |
| E2E | Playwright (desktop + Pixel 7) against the real backend | see journeys below | `web/e2e` |
| Static | tsc strict, ESLint (react-hooks, no-explicit-any), `pnpm audit` | | CI |
| Performance | Lighthouse (manual/CI optional), bundle size from `vite build` | | docs |

## Required E2E journeys
1. Visitor browses loans and opens a product. 2. Visitor calculates EMI (backend calculator). 3. Visitor submits an enquiry with consent (202 + reference). 4. Customer OTP login and application tracking. 5. Staff login with TOTP, creates a product. 6. Staff uploads a products CSV and reviews validation (commit by a second user). 7. Staff approves an affiliate. 8. Approved affiliate creates a tracking link. 9. Staff reviews campaign/finance reports. 10. Unauthorised access is blocked (customer → `/admin`, affiliate → another publisher's data → 403/404, anonymous → redirect).

Preconditions: `pnpm dev:db && pnpm seed:dev && pnpm start:dev` in the repo root (dev SMS simulator logs OTPs; staff TOTP secret is read from the enrolment screen with `otpauth`). E2E helpers that need server-only values (OTP codes) read them through the dev log or use dedicated seed users; they never run against production.

## Specs in `web/e2e`
| Spec | Covers |
|---|---|
| `public-and-customer` | find a loan, EMI via backend, enquiry with consent (+ invalid mobile), customer OTP login and account, anonymous redirects, API 401s (desktop + mobile) |
| `admin` | product create via real form; partner CSV import with duplicate/invalid rows, uploader refused, second admin commits (step-up); insurance CSV import end to end |
| `growth` | reviewer cannot approve, approver approves + activates, affiliate accepts invite and creates a link, finance page |
| `workflows` | product lifecycle with two admins and step-up, publicly visible then archived; `/r/:code` redirect (fin_ref, no open redirect, unknown code → `/`); session expiry; customer saved product + support ticket with staff reply; lead status options; role creation with step-up |
| `crawl-public`, `crawl-auth` | every public, customer, portal and admin route at 320/768/1280 px: page errors, unexpected API failures, blank pages, `undefined`/`NaN` text, horizontal overflow; screenshots in `docs/screenshots/` |
| `flows-content` | CMS 3-person publishing, FAQs/authors/redirects/media/consent, users/roles incl. a permission-limited login, settings 202 approval, exports (PII masking), teams/routing, reports |
| `flows-crm` | leads, applications via signed partner webhooks + documents, partners lifecycle, customer/affiliate account actions, forgot/reset password, audit chain |
| `flows-money` | campaign lifecycle, participants + content review, publisher actions, tracking link → conversion → commission, rules/adjustments via maker-checker, payouts incl. payment webhook, finance totals vs ledger |
| `a11y` | axe WCAG 2.0/2.1 A+AA, serious/critical violations fail |

Run everything hermetically with `cd web && pnpm test:e2e:all` (core specs share one fresh stack; each `flows-*` spec gets its own, because they create routing rules, approved commission rules and settings that contaminate other specs; needs Postgres on :5432 and `pnpm build` at the repo root). Single spec: see `docs/frontend-deployment.md` (E2E needs the API with `WORKER_ENABLED=true`, `LOG_LEVEL=debug`, relaxed auth throttles, and `E2E_API_URL`, `E2E_BASE_URL`, `E2E_API_LOG`). Runs are serialised (one worker) because staff TOTP codes are single-use per 30 s window.

## Verification status
Actual command output and counts are recorded in `docs/production-readiness-report.md`; raw logs are in `docs/test-runs/`. Anything not executed is listed there as unverified.
