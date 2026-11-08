# Operations runbook (wave 2, agent D)

Complements `docs/operations/RUNBOOKS.md` and `DISASTER_RECOVERY.md`. Everything here exists in the code; nothing is aspirational unless marked.

## Signals

| Signal | Where | Notes |
|---|---|---|
| Prometheus metrics | `GET /metrics`, `Authorization: Bearer $METRICS_TOKEN` | 404 when `METRICS_TOKEN` is unset, 401 on a wrong token. Route patterns only (never URLs/ids) |
| Deep health | `GET /api/v1/health/details` (same bearer) | database latency, redis (configured/reachable/degraded calls), jobs (oldest runnable age, pending, dead letters), adapters (simulators, production warnings), error tracking on/off. 503 if the database is down, `degraded` otherwise |
| Liveness/readiness | `/api/v1/health/live`, `/ready` | public, minimal; readiness = database only |
| Error tracking | `SENTRY_DSN` (https, off by default) | Sentry-compatible envelope, no SDK. Only scrubbed exception text, route pattern, method, status, request id, job queue. No user/request/body/header/extra. 30 events/minute cap |
| Request id | `x-request-id` header in/out, `correlationId` in every error body, log lines, Sentry tag, forwarded to vendors | Ask the customer for the id shown in the error |

New gauges: `background_jobs_queue_depth{queue,status}`, `background_jobs_dead_letter`, `background_jobs_oldest_due_age_seconds`, `cache_redis_degraded_calls`, `privacy_requests_overdue`, `erasure_runs{status}`, plus the existing latency histogram, 5xx counter and db pool gauges.

## Alerts to configure

| Alert | Expression (suggested) | Action |
|---|---|---|
| API down | `up == 0` for 2m or `/health/ready` non-200 | Check DB, deploy |
| 5xx rate | `sum(rate(http_server_errors_total[5m])) / sum(rate(http_request_duration_seconds_count[5m])) > 0.02` for 10m | Error tracker by request id |
| Latency | `histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[5m]))) > 1.5` for 10m | Capacity report thresholds |
| Job backlog | `background_jobs_oldest_due_age_seconds > 300` for 10m | Worker down? `WORKER_ENABLED`, dedicated worker process |
| Dead letters | `background_jobs_dead_letter > 0` for 15m | Inspect `/admin/system`, fix cause, requeue |
| DB pool | `db_pool_connections{state="waiting"} > 0` for 5m | Raise `DB_POOL_MAX` or fix slow queries |
| Redis degraded | `increase(cache_redis_degraded_calls[10m]) > 0` | Limits are per-process meanwhile; fix Redis |
| DPDP SLA | `privacy_requests_overdue > 0` | Statutory deadline; work the queue at `/admin/privacy-requests` |
| Erasure stuck | `erasure_runs{status=~"PARTIAL|FAILED|BLOCKED_LEGAL_HOLD"} > 0` for 1h | Open `/admin/privacy/erasure`, re-run or lift the hold |
| Backups | Provider alert: last successful snapshot older than 26h; PITR lag > 15m | See below |

## Erasure and retention (operating)

1. Customer files a DELETION request; staff with `privacy:handle` starts it.
2. `/admin/privacy/erasure`: pick the request, **Dry run** (rolled-back, exact counts), then **Plan real run**, **Request approval** (step-up).
3. A different admin approves at `/admin/approvals` (step-up). Self approval is refused.
4. **Execute** (step-up). Result per store: erased / retained with the legal reason / nothing. A completion certificate (id + SHA-256 digest of the steps) is stored in the run and the request is closed. A failed step leaves the run `PARTIAL`; run Execute again (idempotent).
5. `retention.legal_hold=true` or an application still in progress blocks execution (`BLOCKED_LEGAL_HOLD`) and also stops the daily purge.
The daily `retention.purge` job also deletes expired application drafts, eligibility requests and offers, insurance quote requests and chat sessions (rows carry their own `expires_at` derived from the existing `eligibility.*` TTL settings).

## Redis

`REDIS_URL` unset: per-process cache and rate limits (fine for one instance). Set: throttler counters, insurance quote cache, public catalogue and rates caches are shared. Redis failure never fails a request: it falls back to per-process behaviour and increments `cache_redis_degraded_calls`. Do not store secrets or personal data in Redis (only public catalogue data, quote outcomes without identity, and counters keyed by IP/route).

## Backup and restore drill

Production recovery uses the provider's snapshots + PITR. The logical drill below proves a dump restores into an empty database with the schema, triggers and migration history intact. Run quarterly and after every migration batch.

```
# 1. dump (custom format) from the source
pg_dump -Fc -h $HOST -U $USER -f fincaploan.dump $DB
# 2. restore into a scratch database, never over the source
createdb $DB_RESTORE && pg_restore --no-owner -d $DB_RESTORE fincaploan.dump
# 3. verify: table count, _prisma_migrations count, append-only triggers, row counts of audit_logs, commission_ledger, customers
# 4. data-bearing check: DATABASE_URL=... pnpm backup-drill   (also verifies the audit hash chain and money totals)
# 5. drop the scratch database; record date, duration, sizes and result in the drill log
```

### Drill result (2026-11-08, scratch Postgres on port 15440)

Executed with `pg_dump 16.15 -Fc` inside the `fin-schema-pg` container against `fin_wd_test` (the migrated e2e schema), restored into a new database `fin_wd_restore` with `pg_restore --no-owner`, then dropped.

| Check | Source | Restored |
|---|---|---|
| public tables | 149 | 149 |
| `_prisma_migrations` rows | 16 | 16 |
| `role_permissions` rows | 305 | 305 |
| `*_append_only` triggers | n/a | 16 present |
| dump size | 443 KB | |
| dump / restore wall time | about 50 s / about 60 s on a host at load average above 100 (not representative) | |

Limits of this drill, stated plainly: the source test database had been truncated by the test suite (0 audit rows, 0 customers), so it proves schema, constraints, triggers and migrations restore cleanly, not data volume or restore time at production size. The data-bearing drill with audit-chain verification is `pnpm backup-drill` (needs superuser and a populated database) and was not re-run in this task. RPO/RTO targets are in `DISASTER_RECOVERY.md`.
