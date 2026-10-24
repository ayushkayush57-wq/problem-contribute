# Capacity report (measured, local, single node)

**What this is:** a synthetic load test of the API on one developer laptop. It is not a staging test and proves nothing about 100,000 concurrent users. No test was run against production or any shared environment.

## Environment
- Hardware: Intel i7-9750H (12 threads), 16 GB RAM, macOS. API, background worker, PostgreSQL 18 (embedded), the load generator (autocannon) and the dev tooling all shared this machine.
- API: `node dist/main.js` + `node dist/worker.js` as separate processes, `NODE_ENV=development`, `LOG_LEVEL=warn`, `DB_POOL_MAX=20`, no Redis (rate limiting in memory). Per-IP rate limits were lifted for this single-IP test (they are production protections).
- Tool: `scripts/loadtest-run.sh` → `scripts/loadtest.mjs` (autocannon), fresh throwaway database `fin_load`, 64 connections, 20 s per scenario. Raw log: `docs/test-runs/loadtest-local.log`. An earlier run of the same script is in `docs/operations/loadtest-run-1.json`.
- Caveat: other processes (dev servers) were idle but resident; numbers are indicative, not a benchmark.

## Results (this run)
| Scenario | Requests | req/s | p50 | p90 | p99 | max | 5xx / errors |
|---|---|---|---|---|---|---|---|
| Browse (list, detail, filtered list) | 26,693 | 1,335 | 39 ms | 64 ms | 295 ms | 546 ms | 0 |
| Calculators (EMI, affordability) | 25,540 | 1,277 | 48 ms | 58 ms | 73 ms | 1,625 ms | 0 |
| Lead capture (POST /leads, writes) | 3,974 | 199 | 301 ms | 385 ms | 560 ms | 1,051 ms | 0 |
| Tracking redirect (`/r/:code`) | 16,769 (all 302) | 838 | 63 ms | 146 ms | 229 ms | 1,935 ms | 0 |
| Mixed journey | 13,706 | 685 | 42 ms | 146 ms | 1,132 ms | 2,684 ms | 0 |

Side effects after the run: 4,713 leads and 18,174 clicks persisted; job queue had 39 pending / 21 running / 14,084 succeeded (the worker kept up with the click and lead jobs during the run).

## What is verified
- One API node sustains ~1.3k req/s on cacheable catalog reads and calculators and ~200 lead writes/s with zero errors at 64 concurrent connections, on a laptop that also hosted the database.
- Lead capture is the write bottleneck (≈300 ms p50 at 64 connections): each lead does consent checks, encryption, blind-index writes and enqueues jobs in one transaction.

## What is NOT verified
- 100,000 concurrent users (or any figure above 64 connections). Nothing here extrapolates to it.
- Multi-node behaviour, a managed Postgres, Redis-backed shared rate limiting, a CDN in front of public GETs, TLS, or real network latency.
- Admin report/dashboard query cost on a large dataset (only ~5k leads were present).
- Browser-side load: Lighthouse figures are in `docs/production-readiness-report.md`.

## Bottlenecks and what a 100k-concurrency target requires (engineering assessment, unmeasured)
1. **Serve public reads from a CDN.** Catalog/content responses already send `Cache-Control: public, max-age=60, s-maxage=300` and are identical for all users; with a CDN most browse traffic never reaches Node. This is the single biggest lever.
2. **Run N stateless API replicas** behind a load balancer (`TRUST_PROXY` hops set), with `REDIS_URL` configured so throttling and caches are shared (in-memory throttling is per-node).
3. **Postgres:** use a managed instance with a connection pooler (PgBouncer) and size `DB_POOL_MAX × replicas` below `max_connections`; add a read replica for admin reports; verify the 79 existing indexes with `EXPLAIN` on production-sized data.
4. **Writes:** lead capture and click ingestion are queued (`jobs` table + worker). Scale workers independently (`WORKER_ENABLED=true` only on worker nodes) and monitor `oldestDueAgeSeconds` (admin System page).
5. **Protect the tracking redirect** (`/r/:code`, ≈840 rps/node) with edge caching of the link→destination lookup and rate limits at the edge.
6. Load-test in a **staging** environment that mirrors the above using the existing `scripts/loadtest.mjs` and `scripts/k6-journeys.js` (k6 was not run here), ramping connections until p99 or error rate breaches the SLO. Record the result in this file.
