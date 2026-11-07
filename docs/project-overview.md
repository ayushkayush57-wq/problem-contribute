# Fincaploan: project overview and architecture

Audience: engineers, reviewers and stakeholders who need to understand what was built, how it fits together, why each approach was chosen, what is verified and what is still open. Everything here reflects the repository as committed; numbers come from real runs recorded in `docs/test-runs/` and `docs/production-readiness-report.md`.

---

## 1. What this is

Fincaploan is an Indian **loan and insurance marketplace** (product discovery, comparison, calculators, enquiries, application tracking) with its own **affiliate and influencer program** and a full **staff back office**.

| Surface | Users | Purpose |
|---|---|---|
| Public site | Anyone | Browse and compare products, run calculators, send an enquiry with consent |
| Customer account | Customers (mobile OTP) | Saved products, enquiries, applications, documents, privacy and support |
| Partner portal | Affiliates, influencers | Campaigns, tracking links, reports, commissions, payouts |
| Admin panel | Staff (password + authenticator) | Catalog, CRM, campaigns, finance, CMS, security, operations |

**What was already there vs what was added in this work**
- The NestJS backend (about 265 routes, 83 tables, 32 modules) existed before this work.
- Added in this work: the whole web app (`web/`), design system and logo assets, contract documentation for every route, new endpoints (public categories, public content list, admin campaign link list, admin payout-profile read, `GET /admin/me`), the insurance CSV import, an MSG91 SMS adapter, a security audit with fixes, a hermetic browser test suite, performance work, and documentation.

---

## 2. Design principles

1. **The server is the only authority.** The UI hides things for convenience; every permission, state transition, balance and workflow rule is enforced by the API.
2. **Money is exact.** Integers in paise and basis points, strings over the wire, `Decimal` where arithmetic is needed. No floats.
3. **Nothing sensitive is silent.** Revealing a phone number, exporting PII, changing a rate, approving a payout all leave an audit entry.
4. **Dangerous actions need more than one person.** Maker-checker approvals, separated duties and fresh MFA (step-up).
5. **Never invent data.** Missing values show as "not supplied", never as zero or a placeholder. Premiums are never estimated. No mock data in production code paths.
6. **Fail closed.** Unknown fields are rejected, a missing consent text blocks submission, a missing SMS provider returns 503 instead of pretending to send.
7. **Test against the real thing.** Backend tests run on real PostgreSQL; browser tests drive the real UI against the real API.

---

## 3. System context

```mermaid
flowchart LR
  V[Visitor / Customer] -->|HTTPS| EDGE
  P[Affiliate / Influencer] -->|HTTPS| EDGE
  S[Staff] -->|HTTPS| EDGE
  subgraph EDGE[nginx / CDN, one public origin]
    SPA[Static React SPA]
    PROXY[Reverse proxy: /api, /r, /sitemap.xml, /robots.txt]
  end
  PROXY --> API[NestJS API]
  API --> PG[(PostgreSQL)]
  API -. optional .-> REDIS[(Redis)]
  WORKER[Worker process] --> PG
  API -->|enqueue jobs| PG
  API -->|OTP| SMS[SMS provider: MSG91]
  API -->|mail| MAIL[Email provider]
  API -->|lead submit / quote| LENDERS[Lenders and insurers]
  LENDERS -->|signed webhooks| API
  PAY[Payment provider] -->|signed webhooks| API
  API -->|payout dispatch| PAY
```

Why one public origin: the refresh cookie is `SameSite=Strict; Path=/api/v1/auth`. Serving the SPA and the API from the same origin lets the browser send it without any CSRF token, and makes the tracking links (`/r/<code>`) work at the public domain.

---

## 4. Runtime architecture

```text
                       Internet
                          |
                 +--------v---------+
                 |   CDN (optional) |  caches public GETs (s-maxage=300)
                 +--------+---------+
                          |
                 +--------v---------+      +--------------------------+
                 |      nginx       |----->| static /assets (immutable)|
                 | SPA + /api proxy |      +--------------------------+
                 +----+--------+----+
                      |        |
          +-----------v--+  +--v-----------+
          |  API node 1  |  |  API node N  |   stateless, scale horizontally
          +------+-------+  +------+-------+
                 |                 |
       +---------v-----------------v----------+      +------------------+
       |        PostgreSQL (primary)          |<-----|  Worker process  |
       |  jobs table is the queue             |      |  imports, clicks,|
       +------------------+-------------------+      |  reports, payouts|
                          |                          +------------------+
                  (read replica for reports)
```

- **API nodes** are stateless. Sessions live in the database; throttling counters move to Redis when `REDIS_URL` is set so all nodes share them.
- **Queue:** the `jobs` table. A separate worker process (`node dist/worker.js`, or `WORKER_ENABLED=true` on one node) claims jobs. No extra broker to run.
- **Files** (uploads, exports, import files) go to a storage directory abstraction (`.storage` locally; swap for object storage in production).

---

## 5. Backend architecture

### 5.1 Modules (domain groups)

| Group | Modules |
|---|---|
| Identity and access | `auth`, `users`, `access-control`, `approvals`, `audit` |
| Catalog | `products`, `partners`, `comparisons`, `calculators`, `imports`, `exports` |
| Customers and leads | `customers`, `leads`, `applications`, `consent`, `support`, `notifications` |
| Growth | `publishers`, `campaigns`, `tracking`, `commissions`, `payouts` |
| Content | `cms` (pages, FAQs, authors, redirects, media) |
| Platform | `settings`, `feature-flags`, `analytics`, `dashboard`, `ops`, `health`, `retention`, `webhooks` |

### 5.2 Request lifecycle

```mermaid
flowchart TD
  R[Request] --> M[Request id, metrics, helmet, CORS]
  M --> T[Throttler per IP and route]
  T --> J[JWT guard: token valid, session live, user ACTIVE]
  J --> G1[Principal type: staff only under /admin]
  G1 --> G2[Permissions: all required held]
  G2 --> G3[Step-up: fresh MFA if route needs it]
  G3 --> V[Validation: whitelist, no unknown fields]
  V --> C[Controller then Service]
  C --> DB[(PostgreSQL: transaction + audit)]
  C --> F[Uniform error JSON with correlationId]
```

The order matters: authentication and authorisation run **before** body validation, so a stale step-up returns 403 even for an invalid body, and unauthorised callers learn nothing about field rules.

### 5.3 API conventions
- Base path `/api/v1` (URI versioning). Outside the prefix: `/r/:code`, `/sitemap.xml`, `/robots.txt`, `/metrics`.
- Success: `{ data, meta? }`. Errors: `{ type, title, status, code, detail?, correlationId }`. Step-up is `403` with `detail.code = STEP_UP_REQUIRED`.
- Auth token endpoints return the token raw; portal and customer logins wrap it in `data`. The client normalises both.
- Pagination: offset `page/pageSize` (max 100); audit log uses cursors.
- Money request bodies: integers (paise); responses: decimal strings. Rates: basis points.
- Idempotency: `Idempotency-Key` on lead capture; server-side keys for partner events, payouts, ledger entries.

---

## 6. Data model

83 tables. Grouped view of the important relationships:

#### Identity and access

```mermaid
erDiagram
  USER ||--o{ USER_SESSION : has
  USER ||--o{ MFA_FACTOR : has
  USER }o--o{ ROLE : user_roles
  ROLE }o--o{ PERMISSION : role_permissions
  USER ||--o| CUSTOMER : is
  USER ||--o| PUBLISHER : is
  USER ||--o{ AUDIT_LOG : acts
```

#### Catalog, leads and applications

```mermaid
erDiagram
  PARTNER ||--o{ PRODUCT : offers
  PRODUCT_CATEGORY ||--o{ PRODUCT : groups
  PRODUCT ||--o| LOAN_DETAILS : has
  PRODUCT ||--o| INSURANCE_DETAILS : has
  PRODUCT ||--o{ PRODUCT_ATTRIBUTE : has
  PRODUCT ||--o{ PRODUCT_REVISION : versions
  CUSTOMER ||--o{ LEAD : makes
  PRODUCT ||--o{ LEAD : enquired
  LEAD ||--o{ LEAD_EVENT : history
  LEAD ||--o{ PARTNER_SUBMISSION : sent
  LEAD ||--o| APPLICATION : becomes
  APPLICATION ||--o{ APPLICATION_DOCUMENT : has
  APPLICATION ||--o{ INFO_REQUEST : has
```

#### Growth, commissions and payouts

```mermaid
erDiagram
  PUBLISHER ||--o{ CAMPAIGN_PARTICIPANT : joins
  CAMPAIGN ||--o{ CAMPAIGN_PARTICIPANT : has
  CAMPAIGN_PARTICIPANT ||--o{ TRACKING_LINK : creates
  TRACKING_LINK ||--o{ CLICK_EVENT : records
  LEAD ||--o| ATTRIBUTION_RECORD : credited
  LEAD ||--o{ CONVERSION_EVENT : produces
  CONVERSION_EVENT ||--o| COMMISSION : earns
  COMMISSION ||--o{ COMMISSION_LEDGER : posted
  PUBLISHER ||--o{ PAYOUT_REQUEST : requests
  PAYOUT_REQUEST ||--o{ COMMISSION : settles
  PAYOUT_REQUEST ||--o{ PAYOUT_TRANSACTION : paid_by
```

Notable choices:
- **Append-only history:** `lead_events`, `application_events`, `conversion_events`, `commission_ledger`, `audit_logs` are insert-only (database triggers block updates; retention purges use an explicit opt-in flag inside one transaction).
- **Balances are never stored.** They are sums of ledger rows in two buckets: `PENDING` (confirmed, in hold) and `PAYABLE`.
- **PII** (phone, email, bank details) is encrypted at rest with a keyed cipher that supports key rotation; a **blind index** (keyed hash) allows lookups and duplicate detection without decrypting.
- **Money columns** are `BIGINT` paise; rates are integer basis points.

---

## 7. Authentication and sessions

### 7.1 Staff: password + authenticator, then session

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  B->>A: POST /auth/login {email, password}
  A-->>B: {mfaToken, mfa: ENROLL | VERIFY}
  alt first time
    B->>A: POST /auth/mfa/enroll {mfaToken}
    A-->>B: {secret, otpauthUrl}  (add to authenticator app)
  end
  B->>A: POST /auth/mfa/verify {mfaToken, 6-digit code}
  A-->>B: {accessToken (10 min)} + Set-Cookie refresh_token (httpOnly, Strict, path-scoped)
  B->>A: GET /admin/me
  A-->>B: {roles, permissions}  (UI gating only)
```

### 7.2 Silent refresh and rotation
```mermaid
sequenceDiagram
  participant B as Browser (in-memory token)
  participant A as API
  B->>A: request with expired access token
  A-->>B: 401
  B->>A: POST /auth/refresh (cookie)  [single-flight + cross-tab lock]
  A-->>B: new accessToken + rotated cookie, old session revoked
  B->>A: replay original request once
  Note over A: Reusing an already-rotated refresh token revokes the whole token family
```

Anonymous visitors never call `/auth/refresh`: a non-sensitive "session hint" in local storage gates the boot-time refresh, so shared-IP rate limits are not burned.

### 7.3 Step-up for dangerous actions
```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  B->>A: POST /admin/payouts/:id/approve
  A-->>B: 403 STEP_UP_REQUIRED
  B->>B: modal asks for fresh authenticator code
  B->>A: POST /auth/step-up {code}
  A-->>B: new access token (mfa fresh for 5 min)
  B->>A: replay the approve request
  A-->>B: 200
```
46 routes are step-up protected (publishing, approvals, payouts, roles, settings, integrations, import commit/rollback, exports of PII, and more).

### 7.4 Customers and partners
- **Customer:** mobile OTP (6 digits, 5 min expiry, 30 s resend cooldown, 5 sends per hour, 5 attempts per code). No password to steal or forget.
- **Affiliate/influencer:** email + password (12+ chars, mixed), lockout after repeated failures. Sensitive changes (payout details) re-ask the password.

---

## 8. Core business flow

### 8.1 Enquiry to payout

```mermaid
sequenceDiagram
  autonumber
  participant V as Visitor
  participant A as API
  participant S as Staff
  participant P as Partner
  participant F as Finance
  V->>A: click /r/code
  A-->>V: 302 landing page + fin_ref
  V->>A: POST /leads (consent, fin_ref)
  A->>A: dedupe, encrypt, attribute
  S->>A: assign, contact, qualify
  S->>A: submit to partner (step-up)
  A->>P: send lead
  P-->>A: signed events up to disbursed
  A->>A: conversion, commission, ledger
  Note over A: hold period, then payable
  F->>A: review, approve, execute (3 people)
  A->>P: payment dispatch
  P-->>A: signed webhook PAID
```

### 8.2 State machines (summaries)

| Entity | States (happy path first) |
|---|---|
| Product | DRAFT → IN_REVIEW → PUBLISHED → (REVISE → DRAFT) → ARCHIVED |
| Partner | DRAFT → PENDING_REVIEW → APPROVED ⇄ SUSPENDED → ARCHIVED (REJECTED) |
| Lead | NEW → CONSENT_VERIFIED → QUALIFIED → ASSIGNED → CONTACTED → INTERESTED → PARTNER_SUBMITTED → ACCEPTED → … → DISBURSED / CLOSED (per-vertical legal table) |
| Application | STARTED → DOCUMENTS_PENDING → SUBMITTED → UNDER_REVIEW → APPROVED → DISBURSED / POLICY_ISSUED → COMPLETED (REJECTED, CANCELLED, EXPIRED) |
| Publisher | VERIFICATION_PENDING → UNDER_REVIEW → APPROVED → ACTIVE ⇄ SUSPENDED → TERMINATED (REJECTED) |
| Campaign | DRAFT → PENDING_APPROVAL → SCHEDULED/ACTIVE ⇄ PAUSED → COMPLETED → ARCHIVED (CANCELLED) |
| Commission | PENDING / UNDER_VALIDATION → CONFIRMED → PAYABLE → APPROVED_FOR_PAYOUT → PROCESSING → PAID (REJECTED, REVERSED) |
| Payout | REQUESTED → UNDER_REVIEW → APPROVED → PROCESSING → PAID (REJECTED, CANCELLED, FAILED) |
| Import job | UPLOADED → VALIDATING → PREVIEW_READY → COMMITTING → COMPLETED (FAILED, ROLLED_BACK) |
| Content page | DRAFT → IN_REVIEW → reviewed → PUBLISHED / SCHEDULED → ARCHIVED |

Rules enforced on the server: the person who started a review cannot approve; a submitter cannot publish their own product; the uploader cannot commit their own import; CMS publishing needs three distinct people (author, reviewer, publisher); the payout executor must differ from reviewer and approver.

---

## 9. Frontend architecture

### 9.1 Layers
```text
web/src
  app/        providers (query client, auth, step-up modal, toasts), layouts, router
  lib/        api client, auth/session, formatting, hooks
  components/ ui primitives, feedback, admin kit (tables, dialogs), public chrome
  features/   one folder per domain, each with routes.tsx, api.ts, types.ts, pages
              public, journeys, account, portal, auth, admin-catalog, admin-crm, admin-growth
```
- **Server state:** TanStack Query (cache, retries only for safe reads, never auto-retry writes, cache cleared on logout or account switch).
- **Form state:** react-hook-form with zod schemas that mirror backend validation. The backend remains the source of truth; server field errors are mapped back onto fields.
- **Auth state:** in-memory access token, derived principal from claims, staff permissions from `GET /admin/me`.
- **Routing:** feature routes are lazy; admin routes sit under one guarded layout that also checks the page's permission.

### 9.2 The API client
One axios instance handles: request ids, envelope unwrapping, problem-JSON parsing into `ApiError`, 401 → single refresh → one replay, 403 `STEP_UP_REQUIRED` → modal → one replay, and per-call opt-out of refresh (so a wrong payout-profile password never logs the user out).

### 9.3 UI rules
- Every page has loading, empty, error (with correlation id) and success states.
- Status is shown with text, never colour alone. Money always uses `formatPaise` on strings.
- Filters live in the URL; lists use server-side pagination and search.
- Destructive or financial actions use confirm dialogs with required reasons where the backend requires them.
- Motion uses opacity/transform only and respects `prefers-reduced-motion`.

### 9.4 Performance work
Self-hosted fonts (removes a render-blocking third-party request), vendor chunk splitting, lazy admin layout and charts, reserved layout height to remove layout shift, gzip in the nginx template.

---

## 10. Security architecture

### 10.1 Controls by threat

| Threat | Control |
|---|---|
| Token theft via XSS | Access token in memory only; refresh cookie httpOnly; CMS HTML sanitised server-side; one reviewed `dangerouslySetInnerHTML` sink; CSP in nginx |
| CSRF | `SameSite=Strict`, path-scoped cookie, token only in response body, same-origin deployment |
| Credential stuffing | argon2 hashes, constant-time dummy hash for unknown users, lockout, per-route throttles |
| Session hijack | Rotation with reuse detection, instant revocation on disable/logout |
| Privilege escalation | Server-side permissions, `assertCanGrant` for roles, `/admin` is staff-only (case-insensitive), step-up on high-risk routes |
| Insider fraud | Maker-checker, separation of duties, append-only ledger and audit chain, reveal-contact audit and daily cap |
| IDOR | Customer and publisher ids always derived from the token; "not yours" answers 404 |
| File attacks | Magic-byte sniffing, size caps, scan hook, signed short-lived download URLs, links redacted in logs |
| CSV/Excel injection | Cells starting `= + - @` rejected on import and neutralised on export; no XLSX parser exposure |
| Open redirect | Destinations built only from stored landing paths; `//host` rejected; redirects table validated |
| Mass assignment | `whitelist` + `forbidNonWhitelisted` on every DTO |
| Replay of partner/payment events | HMAC signature + timestamp window + event id idempotency |
| Data exposure | PII encrypted, masked by default, exports mask unless `sensitive:view`, logs redact secrets |
| Supply chain | `pnpm audit --prod` in CI; high advisories (multer, body-parser) fixed; risky `xlsx` package deliberately not added |

### 10.2 Trust boundaries
Browser (untrusted) → edge → API (trusted, authoritative) → database. Partners and the payment provider are external parties authenticated only by signed webhooks. Staff secrets (integration credentials) are write-only and never returned.

### 10.3 Dev convenience, locked out of production
`DEV_STAFF_PASSWORD_ONLY=true` lets staff sign in without an authenticator on a local machine. The process **refuses to boot in production** if it is set, and each such login is audited.

---

## 11. Integration architecture (ports and adapters)

| Port | Production adapter | Dev/test adapter | Status |
|---|---|---|---|
| SMS (customer OTP) | MSG91 (flow API, DLT template, key in header) | Simulator (logs masked code) | MSG91 tested against mocked HTTP only |
| Email | Provider adapter via env | Simulator | Not connected |
| Lead submission to partners | Per-partner adapter, activated with step-up | Simulator | Not connected |
| Malware scan | Scanner port | Simulator | Hook only |
| Payments | Provider webhook contract (signed) | Simulated webhook in tests | Contract verified, provider not connected |

The simulator cannot be selected in production (`validateEnv`), and the admin System page flags any simulator adapter so a launch cannot silently depend on one.

---

## 12. Background jobs and operations

- **Jobs:** import validation and commit chunks, click buffer flush and attribution, daily analytics summaries, hold-release of commissions, scheduled publishing, retention purge, exports, notifications.
- **Observability:** `/health/live` and `/health/ready`, Prometheus `/metrics` (bearer token), structured pino logs with request ids, admin System page (queue depth, oldest due job, adapters, webhook failures, readiness warnings).
- **Safety:** retention has a legal-hold setting and a preview before purge; key rotation script with dry run; backup/restore drill script.

---

## 13. Deployment architecture

- **Containers:** API image (also runs the worker) and a web image (nginx serving the SPA and proxying API traffic). `docker-compose.yml` is for local Postgres/Redis; nginx image was written but never built on the dev machine (no Docker there).
- **Environments:** local, staging, production share the same artefacts; configuration is environment variables validated at boot (production rules reject placeholder secrets, http origins, open CORS, simulator SMS, Swagger).
- **CI:** GitHub Actions run format, lint, typecheck, unit, e2e on real Postgres, migration drift check, build, OpenAPI regeneration, backup drill, dependency audit, secret scan; a `web` job runs typecheck, lint, unit, build, API-coverage audit, audit.
- **Not done:** no deployment, DNS change or production credentials were touched.

---

## 14. Scalability plan

| Stage | Setup | Evidence |
|---|---|---|
| Today | 1 API + worker + Postgres on a laptop | ~1,300 req/s catalog reads, ~200 lead writes/s, 0 errors at 64 connections |
| Stage 1 | CDN for public GETs, gzip/brotli, 2–3 API replicas, Redis for throttling | Public responses already `Cache-Control: public` |
| Stage 2 | Managed Postgres + PgBouncer, read replica for admin reports, separate worker pool | Index review with EXPLAIN on production-size data |
| Stage 3 | Edge-cached tracking redirect, queue partitioning, autoscaling, staging load test (k6 script exists) | Not run |

The 100,000-concurrent-user target is **not verified**. The frontend cannot guarantee it; it depends on stages 1–3 and a staging test.

---

## 15. Quality strategy

| Layer | Tool | Count (last run) |
|---|---|---|
| Backend unit | Jest | 50 passed |
| Backend e2e on real Postgres | Jest + supertest | 282 passed, 1 failed (policy conflict, see §18) |
| Security regression | Jest e2e | 37 tests inside the above |
| Web unit and components | Vitest + Testing Library | 152 passed |
| Browser e2e | Playwright against the real API | 65 passed in 4 isolated stacks (+26 rerun after layout fixes) |
| Accessibility | axe in Playwright | 11 pages, no serious/critical violations |
| Route coverage | `api-coverage.mjs` (static) and `runtime-coverage.mjs` (from API logs) | 254 of 265 integrated by source scan; 230 of 265 answered real browser traffic |
| Performance | Lighthouse, autocannon | Mobile 66–75, desktop 98–99 |

Runner: `cd web && pnpm test:e2e:all` builds a fresh database, API, worker and Vite server per group, so specs that create routing rules, approved commission rules or settings cannot contaminate each other.

---

## 16. Decision log

| # | Decision | Alternatives | Why this | Cost |
|---|---|---|---|---|
| 1 | PostgreSQL + Prisma | MongoDB | Transactions, constraints, ledger integrity | Rigid schema, migrations |
| 2 | Jobs in Postgres | Redis/BullMQ, SQS | One less moving part, transactional enqueue | Lower throughput than a broker |
| 3 | Access token in memory + httpOnly refresh cookie | localStorage JWT | XSS cannot read credentials | Same-origin required; refresh complexity |
| 4 | SPA (Vite) | Next.js SSR | Fast to build, clear API boundary | Weaker SEO and first paint |
| 5 | Paise integers, bps | Decimal strings, floats | Exactness, simple to compare | Conversion at the UI edge |
| 6 | Ledger derived balances | Stored balance column | No silent edits, auditable | Sums cost more at huge scale |
| 7 | Maker-checker in a generic approvals table | Per-feature flags | One audited mechanism | Needs 2–3 admins |
| 8 | Server-side calculators | Client JS | One versioned formula, no drift | Network round trip |
| 9 | CSV-only import | XLSX | Safe parsing, no unpatched dependency | Users export CSV from Excel |
| 10 | Hash-chained audit log | Plain table | Tamper evidence | Append-only discipline |
| 11 | Blind index for PII lookup | Plain phone column | Dedupe without storing plaintext | Exact-match only |
| 12 | Contract-first frontend (docs per route) | Code first | No guessed endpoints, fewer integration bugs | Up-front reading |
| 13 | Hermetic E2E stacks | One shared stack | No cross-test contamination | Slower (~40 min) |
| 14 | Self-hosted fonts | Google Fonts | Faster LCP, tighter CSP, privacy | Larger repo bundle |
| 15 | Remove `xlsx` from plans | Add SheetJS | Unpatched advisories | No native Excel import |

---

## 17. Feature catalogue (problem → approach → why → limit)

| Feature | Problem | Approach | Limit |
|---|---|---|---|
| Catalog and detail | Stale or misleading rates | Status workflow; publish needs data source, recent verification, disclaimer, approved partner; missing = "not supplied" | No premium quotes for insurance |
| Comparison | Comparing non-equivalent fields | Same-category only (2–4 products); rows carry formats; `available:false` shown honestly | Attribute labels come from a hard-coded fallback plus category schema |
| Calculators | Wrong or inconsistent maths | Backend formulas with version, assumptions, disclaimer | No premium or prepayment calculator |
| Lead capture | Duplicates, no consent proof | Idempotency key, versioned consent, dedupe, encryption | Anonymous leads link to a customer by phone (decision pending) |
| Lead CRM | Illegal moves, PII leakage | Per-vertical transition table, routing, SLA, audited reveal | No team-wide follow-up list |
| Applications | Fake status, unsafe files | Status only from signed partner events; sniffed uploads; signed downloads | No per-application timeline for customers |
| Affiliate tracking | Bots, self-referral, off-site redirects | Click classification, fraud flag, consent-gated visitor cookie, stored-path redirects | No promo-code creation API |
| Commissions | Disputed or edited balances | Append-only ledger, hold, reversal on conversion reversal | Rules cannot be edited, only ended |
| Payouts | Unauthorised or repeated payments | Reviewer/approver/executor separation, bank-version binding, idempotent webhook | Real provider not connected |
| Imports | Bad bulk data | Async validation, per-row errors, four-eyes commit, retry, rollback; insurance import with 30 category-aware columns | CSV only |
| CMS | Unsafe HTML, unreviewed copy | Markdown sanitised on the server, three-person publish, redirects | SPA SEO limits |
| Privacy | Compliance evidence | Consent versions, data-subject requests, retention with legal hold, key rotation | Consent texts are dev placeholders |
| Admin UX | Hard to operate | Permission-aware navigation, server-paged tables, confirm dialogs, status badges, URL filters | Some pages show ids where names are not returned |

---

## 18. What was done, and what is open

**Delivered**
- Complete web app (public, account, portal, admin) wired to the real API.
- New backend endpoints and fixes, including three missing email templates (password reset flow was silently broken), two high dependency advisories, four security-audit findings, lead-to-customer linking, and an admin route-level permission gate.
- Insurance CSV import, MSG91 adapter, dev-only direct staff login (non-production).
- Documentation: route map, component map, API integration and runtime coverage, security review, capacity report, deployment, testing plan, gaps, readiness report, this overview.

**Open decisions**
1. MFA-reset rule vs its test (the only failing backend test).
2. Link anonymous enquiries to customers at creation, or only at OTP login.
3. Public cache lag after unpublish (60 s browser, 300 s CDN).

**Blockers before real launch**
SMS and email provider credentials, real partner adapters, payment provider, TLS and same-origin proxy, Redis, managed Postgres with pooler, worker process, backups and monitoring, CDN, staging load test, real consent and legal content.

**Not verified**
Live providers, real devices and non-Chromium browsers, the nginx container, k6 journeys, and any scale beyond one laptop.

---

## 19. Roadmap (suggested order)

1. Configure SMS and email providers; run an end-to-end OTP and reset test with real credentials.
2. Stand up staging (nginx + API replicas + Redis + managed Postgres + worker) and run the k6 and autocannon profiles.
3. Add CDN and compression; target mobile Lighthouse 90+ (trim unused JS, route-level preloading).
4. Decide the two policy items and close the failing test.
5. SEO: pre-render public routes (or move the public site to SSR) and emit `/content/<slug>` canonicals.
6. Real partner and payment adapters, one at a time, each behind the existing port.
7. Real legal content in the CMS; DPDP review of consent text.
8. Smaller improvements: tracking-link list for publishers, content-submission list endpoint, payout minimum exposure, staff name lookup.

---

## 20. Demo script (10 minutes)

1. **Public:** `/loans` → open a product (data source and verification date shown) → compare two → EMI calculator → enquiry with consent.
2. **Customer:** OTP login → saved products, support ticket, privacy request.
3. **Admin (two browsers):** create product → submit → second admin publishes (step-up prompt) → appears publicly.
4. **Import:** upload an insurance CSV with one bad row → validation report → second admin commits.
5. **Growth:** affiliate registers → staff verify, review, approve (different person) → campaign → affiliate creates link → `/r/<code>` redirect → enquiry → conversion → commission in ledger.
6. **Money:** payout request → review → approve (different admin) → batch → payment webhook → PAID.
7. **Trust:** audit log "Verify integrity", then try a forbidden action as a limited role.

### Likely questions
- *Why not store the token in localStorage?* XSS could read it. Memory + httpOnly cookie removes that path.
- *Why a ledger instead of a balance column?* Nobody can edit history; every number can be explained.
- *Why do some actions need three people?* To make single-person fraud or mistakes impossible by design.
- *Is it production-ready?* The application is feature-complete and well tested locally; the external providers, infrastructure and a staging load test are still required.
- *Can it handle 100,000 users?* Not proven. One node does about 1.3k req/s on reads; the plan in §14 explains how to reach the target and how it must be measured.

---

## 21. Repository map

```text
/                      NestJS API (src/), Prisma schema and migrations, scripts, backend tests (test/)
docs/                  overview, readiness, security, capacity, API matrices, per-route contracts (_parts/)
docs/test-runs/        raw logs of the runs quoted above
docs/screenshots/      route screenshots at 320 / 768 / 1280 px
web/                   React app, Playwright specs (e2e/), helper scripts (scripts/)
.github/workflows/     CI (backend + web jobs) and deploy
```

## 22. Run it locally

```bash
pnpm install && cp .env.example .env            # set JWT_SECRET, ENCRYPTION_KEY
pnpm dev:db && pnpm prisma migrate deploy && pnpm seed:rbac && pnpm seed:dev && pnpm seed:dev-catalog
ADMIN_EMAIL=you@example.com ADMIN_NAME=You ADMIN_PASSWORD='a-long-password' pnpm create-admin
WORKER_ENABLED=true pnpm start:dev               # API on :3000 (add DEV_STAFF_PASSWORD_ONLY=true locally to skip the authenticator)
cd web && pnpm install --ignore-workspace && pnpm dev   # http://localhost:3001
# verify
pnpm typecheck && pnpm lint && pnpm test && pnpm test:e2e
cd web && pnpm typecheck && pnpm lint && pnpm test && pnpm build && pnpm test:e2e:all
```

## 23. Glossary

- **Paise / bps:** 1 rupee = 100 paise; 1 percent = 100 basis points.
- **Maker-checker:** one person proposes, a different person approves.
- **Step-up:** re-entering a fresh authenticator code for a sensitive action.
- **Blind index:** a keyed hash that allows exact-match lookup of encrypted data.
- **Hold period:** days a confirmed commission waits before it becomes payable.
- **Attribution:** crediting a lead to the affiliate whose link was clicked first or last.
- **DLT:** India's SMS template registration required for transactional messages.
- **Hermetic test:** a test run with its own fresh database and servers, independent of others.
