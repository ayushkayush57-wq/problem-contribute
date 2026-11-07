# Changelog

## Unreleased - E1 catalogue depth (PRD wave 1)

- Typed loan and insurance catalogue: category-driven field schema (`GET /admin/product-categories/:id/field-schema`), validated `categoryDetails` per category, structured fees, versioned rate slabs, riders, insurer CSR rows with year and source, lender profile on partners, indicative all-in cost illustration, publish readiness endpoint and extended publish rules. Rate slab feed import kind `RATE_SLABS`; product import templates gain optional wave-1 columns. Admin form is category-driven; public product, listing and compare pages render the new data with stale-data warnings. See `docs/e1-catalog.md`.

## Unreleased — web frontend

- New `web/` app: public site (catalog, detail, compare, calculators, enquiry, CMS), customer account, affiliate/influencer portal, staff admin (catalog, imports, CMS, CRM, growth, finance, operations). See `docs/frontend-*.md`.
- API: added `GET /admin/me` (staff identity + permissions, used for UI gating); fixed `GET /admin/attribution-report` query validation (`from`/`to` caused 500); route-security test updated for these and for the reviewed password-reset public routes.
- Dev tooling: `pnpm seed:dev-catalog` (labelled sample catalogue), regenerated OpenAPI/authorisation matrix, `web` CI job.

## Phase 10 - performance and production readiness
- Observability: Prometheus `/metrics` (token-protected, low-cardinality labels), slow-query log (statement text only), pool/job gauges, `statement_timeout`, bounded pg pool, proxy-aware client IPs, JSON body limit, HSTS in production, worker entry point (`dist/worker.js`).
- Production guard rails in env validation (https origins, no placeholder secrets, entropy, proxy hops).
- Load tests (autocannon scripts, k6 plan) found and fixed: undeclared `multer` dependency (boot crash outside Jest), audit-chain lock on public lead capture, worker throughput cap, catalog read CPU, hard-coded redirect throttle. Added micro-caches with immediate invalidation on governed changes.
- Indexes for time-range rollups; schema drift check in CI.
- Backup/restore drill with audit-chain verification (positive and negative tests); resilience tests (stale jobs, poison jobs/rows, circuit breaker, readiness).
- Security review artefacts: generated authorisation matrix + structural route-security test; dependency audit clean (sanitize-html upgraded, js-yaml override).
- Docs: this documentation set, runbooks, DR, deployment, environment reference.

## Phase 9 - analytics and integrations
`analytics_daily` rollups (idempotent, refreshed every 15 min), seven reports with stated definitions, integration health from real delivery outcomes, system status with production-readiness warnings, webhook event feed, dashboard sections/filters by permission. Migration `phase9_analytics_daily`.

## Phase 8 - CMS, SEO, communications, support, import/export
Editorial workflow with sanitised rendering, sitemap/robots, redirects (loop/shadow protection), media; notification templates with variable validation, provider fallback, preferences and consent; support tickets; CSV import with dry-run, maker-checker commit and rollback; asynchronous, purpose-bound exports with signed expiring links. Migrations `phase8_*`.

## Phase 7 - commissions and payouts
Effective-dated rules (maker-checker), commission records with calculation snapshots, append-only idempotent ledger with PENDING/PAYABLE buckets, hold and release, budgets, reversals/clawbacks, payout profiles (encrypted), dual-control payout lifecycle, signed provider callbacks, reconciliation and liability reports. Migrations `phase7_*`.

## Phase 6 - affiliates, influencers, tracking
Publisher lifecycle, campaigns with approvals/caps, participation and content approval, authorised tracking links (QR, UTM), safe redirect, click pipeline with bot flags, attribution (windows, models, promo, self-referral), exactly-once conversions. Migrations `phase6_*`.

## Phase 5 - customers, leads, applications
Customer OTP identity, consent-gated lead capture, CRM (assignment, SLA, follow-ups, provenance-checked statuses), partner routing with delivery guarantees and webhooks, applications and documents. Migration `phase5_customers_leads`.

## Phase 4 - products and partners
Catalog (loan/insurance), partner lifecycle and integrations, publication gates, comparison, calculators, durable job queue. Migration `phase4_catalog`.

## Phase 3 - admin foundation
Settings registry, feature flags, maker-checker approvals, dashboard, role management, password change. Migration `phase3_admin`.

## Phase 2 - identity and security
Staff auth with MFA, sessions, RBAC, audit chain, consent foundation. Migration `phase2_identity`.

## Phase 1 - foundation
NestJS/Prisma scaffold, config validation, logging, errors, health, Docker, CI.
