# Architecture

Status: implemented through Phase 10 (backend + admin API). There is **no browser UI yet**: the admin panel, affiliate/influencer portals and customer site are API surfaces awaiting a front end.

## 1. Shape

A modular monolith (NestJS 11, TypeScript strict, Prisma 7, PostgreSQL 16+) with two entry points built from the same code:

| Process | Entry | Role |
|---|---|---|
| API | `dist/main.js` | HTTP only. Stateless; scale horizontally behind a load balancer. |
| Worker | `dist/worker.js` | Runs the job poller (partner delivery, notifications, rollups, scheduled publishing, exports, imports). No HTTP listener. Scale independently. |

```
Client/CDN -> LB -> API xN ---> PostgreSQL (pooled, statement timeout)
                      |             ^  background_job_records (durable queue, SKIP LOCKED)
                      v             |
                 enqueue (in the SAME transaction as the change = transactional outbox)
                                    |
                    Worker xN ------+--> adapters (SMS / email / WhatsApp / partners / payments)
```

**Why not microservices / Redis / BullMQ (yet).** One database gives transactional consistency for money and consent. The queue lives in Postgres so a job is enqueued atomically with the business change (no dual-write) and needs no extra infrastructure. Redis is **not used**: rate limiting is per-process (see Known limits). Extract a service only when measured load justifies it; the first candidate is click ingestion.

## 2. Layering

`controller` (DTO validation, guards, no logic) -> `service` (use case, transaction, authorisation, audit) -> pure domain functions (state machines, commission maths, calculators) -> Prisma. Cross-module side effects go through hooks/jobs (`LeadHooks`, `ConversionHooks`, `LinkEvents`, `CatalogEvents`) so modules do not import each other's internals. External systems are reached only through ports in `src/integrations/ports.ts`.

## 3. Modules (src/modules)

| Area | Modules |
|---|---|
| Identity & control | auth, users, access-control (RBAC), audit, consent, approvals (maker-checker), settings, feature-flags, dashboard |
| Catalog | products (loans + insurance, comparison, public catalog), partners (+ contracts, integrations), calculators |
| Sales | customers (OTP login, privacy requests), leads (CRM, routing, partner submission, webhooks), applications (documents) |
| Growth | publishers (affiliates + influencers), campaigns, tracking (links, redirect, clicks, attribution, conversions) |
| Money | commissions (rules, ledger, reports), payouts |
| Content & comms | cms (content, SEO, redirects, media), notifications, support |
| Data & ops | imports, exports, analytics (rollups, reports), ops (integration + system health) |

Cross-cutting: `src/common` (crypto/PII, guards, decorators, hooks, files, utils), `src/infrastructure` (database, jobs, observability), `src/integrations` (ports + simulators).

## 4. Key design decisions

| Topic | Decision |
|---|---|
| Money | `BIGINT` paise + currency; JSON carries money as strings; arithmetic in decimal.js, rounded half-up to the paisa. |
| Ledger | `commission_ledger` is append-only (DB trigger), idempotent by unique key; balances are always derived. Corrections are new entries. |
| Status provenance | Statuses asserted by a third party (approved, disbursed, policy issued ...) can only come from a verified partner event or an admin override that carries written evidence. Every status change stores who/what asserted it. |
| Consent | Versioned text, append-only records, fail closed when text is missing, partner sharing re-checked at send time. |
| Auth | Staff: Argon2id + mandatory TOTP, 10-min JWT tied to a server-side session (instant revocation), rotating refresh with reuse detection. Customers: mobile OTP. Publishers: password (+ re-auth for payout details). |
| AuthZ | Deny by default; permission strings; row-level scope in services; fresh-MFA step-up for sensitive actions; maker-checker via a generic approvals framework. `docs/api/AUTHORIZATION_MATRIX.md` is generated from the code and guarded by a test. |
| Concurrency | Optimistic status claims (`UPDATE ... WHERE status = <expected>`), row locks (`FOR UPDATE`) for caps/budgets, advisory locks for per-entity serialisation, unique keys for idempotency. Each is covered by a race test. |
| PII | AES-256-GCM fields + HMAC blind indexes; PII never in logs, URLs, metrics labels or notification bodies. |
| Time | `timestamptz`, sessions forced to UTC; reports use UTC days. |

## 5. Request pipeline

helmet + metrics -> JSON body limit -> ThrottlerGuard -> JwtAuthGuard -> PermissionsGuard (permissions, principal type, step-up) -> ValidationPipe (whitelist, reject unknown fields) -> controller -> service -> `AllExceptionsFilter` (uniform RFC 7807-style errors, no internals).

## 6. Scaling stance (see PERFORMANCE_TESTING.md)

100,000 concurrent users is a capacity *objective*, **not demonstrated**. Measured single-instance numbers on a laptop are recorded honestly in PERFORMANCE_TESTING.md. Levers already in place: stateless API, separate workers, pooled DB with statement timeout, public-catalog and config micro-caches, CDN-friendly `Cache-Control` on public data, asynchronous clicks/notifications/partner calls, summary tables for reports, bulkhead + circuit breaker per partner. Levers still required for the target: Redis-backed rate limiting, read replica for reports, CDN in front, horizontal load tests.

## 7. Known limits (read before launch)

- No real vendor adapters: SMS, email, WhatsApp, payment rail, lender/insurer APIs, malware scanning and S3 storage are simulators or local disk. Production boot reports each as a readiness warning (`GET /admin/system/status`) and sends fail closed.
- Rate limiting is in-memory per instance: effective limits are multiplied by instance count.
- No distributed tracing (correlation ids + Prometheus metrics only).
- Competitor research and legal review were **not** performed; see PRIVACY_AND_COMPLIANCE.md.
