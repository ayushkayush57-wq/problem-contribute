# Wave 2 D: erasure, retention, Redis cache, observability, pre-render

Operational procedures and alerts: `docs/runbook.md`. SSR background: `docs/ssr-decision.md`.

## 1. DPDP erasure orchestrator

Code: `src/modules/erasure/` (steps in `erasure.steps.ts`). Table: `erasure_runs` (schema unchanged; no new column).

State machine of a run: `PLANNED` (real run, awaiting approval) -> `RUNNING` -> `COMPLETED` | `PARTIAL` (a step failed; re-run) | `BLOCKED_LEGAL_HOLD`. Dry runs are stored with `dry_run=true` and `COMPLETED`.

| Endpoint | Permission | Notes |
|---|---|---|
| `POST /admin/erasure-runs` `{privacyRequestId, dryRun}` | `erasure:run` | DELETION requests only, request open. Dry run executes every step and rolls each transaction back: exact counts, no change. A second live run while one is open is 409 |
| `POST /admin/erasure-runs/:id/request-approval` | `erasure:run` + step-up | opens an `erasure.execute` approval (existing engine). Approver needs `approvals:decide` + `erasure:run`, must differ from the requester |
| `POST /admin/approvals/:approvalId/approve` | existing | records an `approval` step in the run |
| `POST /admin/erasure-runs/:id/execute` | `erasure:run` + step-up | 409 until approved by a second admin; idempotent (a completed run returns the same certificate); checks `retention.legal_hold` and in-progress applications first |
| `GET /admin/erasure-runs`, `/:id` | `erasure:run` | server paginated, includes approval status |
| `GET /me/privacy-requests/:id/erasure` | customer | stage `NOT_STARTED/AWAITING_APPROVAL/APPROVED/IN_PROGRESS/ON_HOLD/COMPLETED`, per-store outcome text, certificate id. No counts, no internals |

`POST /admin/privacy-requests/:id/complete` now refuses DELETION (409): deletion completes only through an executed run, which also closes the request (`privacy.deletion_completed` audit). After completion the customer account is disabled, so the status is visible until then.

Steps (each in its own transaction; result `ERASED` / `RETAINED` / `NOTHING`, plus `retained: <reason>`): credit (E5 `purgeCustomerData` + consents withdrawn, consent artefacts kept), kyc (payload and summary erased, verification row kept: PMLA/RBI), account_aggregator, vault (rows scrubbed + soft deleted, blobs deleted from storage after commit, shares revoked, extractions cleared), policies_loans (numbers erased; manual rows soft deleted; platform rows kept: IRDAI/RBI), reviews_qa (text removed, rating kept), chat (by table name, skipped if absent; append-only deletes use the purge flag), callbacks and advisor notes, notifications (in-app, preferences, delivery logs scrubbed), eligibility (requests, offers, drafts, quote requests), engagement (saved, alerts, push; opt-in proof kept and opted out), analytics (customer id events), financial_records (applications, documents, ledgers, referrals, complaints retained with reason; complaint contact erased), profile (customer, leads, fingerprints, login disabled, sessions revoked).
Run records hold counts and reasons only. The certificate (`ERC-...`) is the final step entry with a SHA-256 digest of all step results.

Retention purge (`retention.purge`, daily, skipped under legal hold): added `application_drafts_expired`, `eligibility_requests_expired` (offers first, purge flag set by the runner; requests still referenced by a live draft are kept), `insurance_quote_requests_expired`, `chat_sessions_expired` (messages first). Expiry comes from each row's own `expires_at`, set from the existing `eligibility.anonymous_ttl_hours`, `eligibility.saved_ttl_days`, `eligibility.draft_ttl_days` and quote/chat TTLs; no new settings were needed.

Admin UI: `/admin/privacy/erasure` (nav "Data erasure", permission `erasure:run`), `web/src/features/admin-privacy/`.

Known gaps: advisor notes and complaints are not individually reviewed by a human before erasure; third parties on a customer's application (co-applicants) are part of the retained loan file; customer is not notified (no template exists); backups hold erased data until they roll off (state this in the privacy notice).

## 2. Cache / rate-limit abstraction

`src/infrastructure/cache/`: `CachePort` (get/set/del/delPrefix/hit/ping), `MemoryCache` (default), `RedisCache` (when `REDIS_URL` is set; falls back to memory per call on failure and counts it), `CacheService` (global; `getJson/setJson`, `shared()` caches) and `SharedTtlCache` (a `TtlCache` with an optional shared second level; with no Redis it is exactly the old `TtlCache`). Values use a JSON codec that round-trips `bigint` and `Date`.
Used by: throttler storage (Redis only; Nest's own store otherwise), insurance quote cache (`quote:` keys, was a per-process Map), public catalogue caches (`catalog:list|cat|slug`) and rates (`rates`). Settings and consent caches and the lender-discovery cache stay in-process (they hold non-serialisable Prisma rows or must be instantly consistent). The old `redis-throttler.storage.ts` was replaced.
Tests: `test/unit/cache.spec.ts` runs one contract suite against `MemoryCache` and `RedisCache` over an in-memory fake client, plus degradation and two-instance sharing; with `REDIS_TEST_URL` it also runs against a real Redis (run here against Valkey 9.1 in a local container, 17/17 passed). `test/e2e/recovery.e2e-spec.ts` redis rate-limit tests use the production limiter and skip without Redis.

## 3. Observability

See `docs/runbook.md`. Added: `GET /api/v1/health/details` (token), queue-depth / dead-letter / privacy-overdue / erasure / Redis-degraded gauges, `ErrorTrackerPort` with Sentry-compatible adapter (`SENTRY_DSN`, `SENTRY_ENVIRONMENT`, off by default, scrubbed, rate-limited, wired to the exception filter and dead-lettered jobs), request-id AsyncLocalStorage forwarded to vendors as `x-request-id`, `HEALTH_JOB_BACKLOG_WARN_SECONDS`. `/metrics` and the token were already present; they remain 404 without `METRICS_TOKEN`.

## 4. Pre-render

Run end to end on 2026-11-08/09 against a seeded dev stack (API 3624). Command: `PRERENDER_SITE_URL=https://www.example.com PRERENDER_API=http://127.0.0.1:3000 pnpm build:prerender` (build, then `scripts/prerender.mjs`). nginx already serves `/index.prerendered.html` for `/` and `try_files $uri $uri/index.html /index.html` elsewhere, so `/admin`, `/account`, unknown routes and every route that was not rendered get the SPA shell.

What the first real run found and what was fixed (the spike had never been executed):
1. Canonical, `og:url` and hreflang URLs carried the temporary local prerender origin (`http://127.0.0.1:<port>`), which would have shipped wrong canonicals to Google. The script now requires `--site`/`PRERENDER_SITE_URL` and rewrites the origin (refuses to run without it).
2. Vite's lazy-chunk `modulepreload` links were absolute to that origin and failed in browsers (`ERR_CONNECTION_REFUSED`); now root-relative.
3. Two `<title>` tags (shell + page); now one.
4. Hubs `/lenders`, `/glossary`, `/learn` were not in the default list when the sitemap was long; added.
Result: 60/60 routes (home, `/loans`, `/calculators`, `/rates`, `/lenders`, `/glossary`, `/learn`, product pages, sitemap paths up to the limit) in about 73 s, zero failures after fixes; the first run rendered 59/60 in 291 s on a machine at load average 400+.

Measured with `scripts/measure-prerender.mjs` (Chromium via Playwright, same `dist/` served both ways by `serve-dist.mjs`, local, unthrottled, a heavily loaded host so absolute times are noisy):
| | words in raw HTML | h1 in raw HTML | FCP (home, /loans, /lenders, /glossary, /learn) | console errors while SPA boots over static HTML |
|---|---|---|---|---|
| SPA only | 6 | no | 336-508 ms | none |
| pre-rendered | 266-1182 | yes | 180-472 ms | none (after fix 2) |
Lighthouse was NOT measured: it is not installed here and there is no network to fetch it, so no SEO/performance/a11y scores are claimed. The crawler-visible change (no content, title and h1 without JS versus full content, one title, correct canonical, JSON-LD) is verified directly. The SPA replaces the markup with `createRoot` (React Router logs a `HydrateFallback` warning); there is no hydration, so no mismatch is possible, and a brief re-render is expected. An existing e2e a11y/crawl run against the pre-rendered build was not done.
Still open: pre-rendered HTML is a snapshot (re-run after catalogue/CMS publishes, schedule in CI); it is not enabled in the Docker image by default.
