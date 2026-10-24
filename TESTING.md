# Testing

```
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test        # unit (no database)
pnpm test:e2e    # integration + API + concurrency against REAL PostgreSQL
```

`pnpm test:e2e` creates/migrates the database `fin_test` (refuses any name not ending `_test`), truncates all data between tests, and runs serially. Locally without Docker: `pnpm dev:db` starts an embedded Postgres. Test settings (high rate limits, cache TTLs of 0, deterministic secrets) live in `test/e2e/env.ts`; production defaults are exercised by dedicated tests in `hardening.e2e-spec.ts`.

## What is covered (last full run: 29 unit tests, 208 e2e tests in 13 suites, all passing)
| Suite | Focus |
|---|---|
| unit (env, crypto, calculators, commission maths) | pure functions; production env guard rails; rounding and reference EMI values |
| auth | login/MFA, replay, lockout, refresh rotation + reuse, concurrent refresh, step-up, privilege escalation, audit chain tamper detection, consent versioning, rate limit |
| admin | settings registry, maker-checker (self-approval, concurrent decisions, DB CHECK), feature flags, dashboard, roles, password change |
| catalog | partner lifecycle & SoD, secrets write-only, product lifecycle & publish gates, scheduling, compliance switch, comparison honesty, calculators API, job queue retry/dead-letter/SKIP LOCKED |
| customers | OTP abuse controls, no enumeration, principal separation, consent, privacy requests (deletion, legal hold, access export) |
| leads | consent enforcement, idempotency + races, dedupe, assignment (round robin, capacity), row scope, status provenance, workflow editing, bulk, follow-ups/SLA, partner submission (field minimisation, withdrawal, outage retry, dead letter, cap), webhooks (signature, replay, order, isolation), applications & documents |
| growth | publisher lifecycle, campaign approvals & caps, link authorisation, content gating, redirect safety, bot/consent cookies, attribution (windows, models, promo, self-referral, no overwrite), conversions (exactly-once, caps under concurrency, reversal, chargeback), publisher reports (no PII) |
| money | rule selection/effective dating, auto vs manual confirmation, budget under concurrency, hold/release, reversal matrix incl. clawback, ledger immutability/idempotency, adjustments, payout lifecycle, SoD, account-swap defence, signed callbacks (duplicate/stale/mismatch), failure return-of-funds, unknown-outcome retry, races, reconciliation, liability |
| comms | CMS workflow/SEO/sitemap/robots/redirects/media, notification templates/fallback/retry/opt-out/consent/rate-limit, support tickets, CSV imports (dry-run, SoD, rollback), exports (permissions, PII masking, expiry) |
| analytics | rollup idempotency, report definitions, integration health states, production-readiness warnings, dashboard filters/sections |
| hardening | metrics auth, headers, body limit, proxy-aware throttling, slow-query log, statement timeout, caches |
| resilience | stale-job reclaim, poison job, click-batch poison row, circuit breaker, readiness |
| route-security | exact public allow-list, every admin route has a permission, principal-type binding, step-up coverage, permission names exist |

Negative and abuse cases are the majority, not the exception. Concurrency claims (exactly one winner) are tested with truly parallel requests.

## Not covered
- Browser UI (none exists), real vendor APIs (simulators only), multi-instance behaviour (single process per test), clock-skew/time-zone matrices, mutation testing, fuzzing, accessibility.
- `k6`/autocannon load tests are scripts, not part of the pass/fail suite (PERFORMANCE_TESTING.md).
- Test data is synthetic; there is no production data in the repository or tests.

## CI
`.github/workflows/ci.yml`: install from lockfile, prisma validate, format, lint, typecheck, unit, migrate-to-empty-DB, **schema drift check**, e2e, build, OpenAPI generation, backup/restore drill, `pnpm audit`; separate jobs for gitleaks and Trivy image scan.
