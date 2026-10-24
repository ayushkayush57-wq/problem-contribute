# Deployment

Status: the repository builds a hardened image and a CI pipeline (`.github/workflows/ci.yml`). `deploy.yml` is a **template** - no registry, cluster or cloud account exists yet, so nothing has been deployed anywhere. Treat this document as the target procedure.

## Topology (assumed: AWS ap-south-1; adapt)
```
CDN/WAF -> L7 load balancer (TLS 1.2+, HSTS) -> API x>=2 (autoscaled on CPU + p95 latency)
                                              -> Worker x>=2 (scaled on queue age)
API/Worker -> PgBouncer -> managed PostgreSQL (multi-AZ, PITR, encrypted, TLS) [+ read replica for reports]
Secrets manager (KMS-backed) -> injected as env at start; private encrypted object store for documents/exports
Prometheus scrapes /metrics (bearer token); logs shipped (JSON) to a central store; audit logs shipped off-box
```
Separate environments: local, test (CI), staging, production - separate databases, secrets, buckets and domains. Staging mirrors production topology.

## Images
`docker build --target runtime` -> API/worker image (production deps only, non-root, healthcheck, `node dist/main.js`; worker overrides CMD with `node dist/worker.js`). `--target tools` -> migrations and admin scripts (`prisma migrate deploy`, `create-admin`, `seed-rbac`); never run it as a long-lived service. Build once per commit, promote the same digest through staging to production.

## Configuration
See ENVIRONMENT_VARIABLES.md. Mandatory production values: `NODE_ENV=production`, `DATABASE_URL`, `JWT_SECRET`, `ENCRYPTION_KEY`, `PUBLIC_BASE_URL` (https), `CORS_ORIGINS`, `TRUST_PROXY` (number of hops), `METRICS_TOKEN`, `PAYMENTS_WEBHOOK_SECRET`. The process refuses to start with placeholder-looking or missing values. `WORKER_ENABLED` stays false on API instances.

**PgBouncer:** transaction pooling works (advisory locks used here are transaction-scoped, statements are unnamed). The app sets `timezone=UTC` and `statement_timeout` as startup options; if your pooler rejects startup options, set them per role instead: `ALTER ROLE app SET timezone='UTC'; ALTER ROLE app SET statement_timeout='30s';`. Size pools so (API + worker replicas) x `DB_POOL_MAX` stays below the pooler's server limit.

## Release procedure
1. CI green (lint, types, unit, e2e on real Postgres, drift check, audit, secrets scan, image scan, backup drill).
2. **Migrate** with the `tools` image against production using a DDL-capable role. Migrations are forward-only and must be **backward compatible with the currently running version** (expand/contract): add nullable columns/tables/indexes first; remove or tighten only in a later release after no running version uses them. Create big indexes `CONCURRENTLY` in a hand-written migration. Never run `migrate reset`/`db push` outside local development.
3. Roll out workers and API gradually (rolling or canary 10 % -> 50 % -> 100 %), waiting for `/api/v1/health/ready` and a stable error rate between steps. Workers drain safely: claimed jobs are re-claimed after 5 min if a worker dies.
4. **Verify** (automated smoke, then a human check): readiness; `GET /products`; a calculator call; a lead capture with a test consent; a signed partner webhook against the sandbox partner; `GET /admin/system/status` shows `productionReadiness.ok` (no simulator warnings once real adapters exist); `GET /admin/finance/reconciliation` has no issues; `GET /admin/audit-logs/verify` is ok.
5. **Roll back** = redeploy the previous image digest (schema stays; it is compatible by rule 2). If a migration itself was faulty, fix forward with a new migration; restoring a backup is a last resort (see DISASTER_RECOVERY.md).

## Day-one checklist (nothing below is automated or evidenced yet)
- [ ] Legal text for consent/notices/publisher terms loaded; compliance switches reviewed by counsel
- [ ] `SMS_PROVIDER=msg91` with `MSG91_AUTH_KEY` (or `_FILE`) and a DLT-approved `MSG91_OTP_TEMPLATE_ID` (boot fails in production otherwise); send a real OTP to a test handset before go-live (the adapter is untested against the live provider). Real adapters bound for SMS (DLT), email, payments, malware scan, object storage; `system/status` clean
- [ ] First admin created with a unique password and MFA; break-glass procedure documented
- [ ] Secrets in the secrets manager; `ENCRYPTION_KEY` escrowed (losing it = losing all encrypted data)
- [ ] Redis-backed rate limiting or WAF rate rules in front (limits are per process)
- [ ] Alerts wired to the budgets in PERFORMANCE_TESTING.md and the runbooks in `docs/operations/RUNBOOKS.md`
- [ ] Backups verified by an actual restore (DISASTER_RECOVERY.md)
- [ ] Load test passed against staging (PERFORMANCE_TESTING.md) - the 100k target is unproven
- [ ] External penetration test and a DPIA completed

## Local
`docker compose up -d postgres` (or `pnpm dev:db` without Docker), `pnpm prisma migrate deploy`, `pnpm start:dev`. Whole stack: `docker compose --profile app up --build` (needs `JWT_SECRET` and `ENCRYPTION_KEY` in the environment).
