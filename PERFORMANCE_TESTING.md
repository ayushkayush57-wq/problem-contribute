# Performance testing

## Target and status
**Objective:** 100,000 concurrent users. **Status: NOT demonstrated.** What exists is a single-instance baseline on a developer laptop, the tooling to repeat it at scale, and the changes the baseline forced. Do not quote the objective as a capability until a staged multi-instance test (below) passes against production-like infrastructure.

"100k concurrent" must be defined before it can be tested. Working assumption (to confirm with the business): 100k connected sessions, ~3 % issuing a request in any given second => ~3,000 req/s, ~90 % reads, bursts of 3-5x for 30-60 s (influencer post, TV spot), p95 read < 300 ms, p95 write < 800 ms, error rate < 1 %, availability 99.9 %, RPO 5 min, RTO 1 h.

## Baseline measured (this repository, `scripts/loadtest-run.sh`)
Environment: Intel i7-9750H (12 threads), 16 GB RAM, macOS. API (1 process, pool 20) + worker (1 process) + PostgreSQL 18 (embedded) + the load generator (autocannon, 64 connections, 20 s per scenario) **all on the same machine**, rate limits lifted (they are a production protection). Dataset: ~5k leads, ~22k clicks. Raw output: `docs/operations/loadtest-run-1.json`.

| Scenario | Req/s | p50 | p90 | p99 | Errors / non-2xx |
|---|---|---|---|---|---|
| Browse catalog (list + detail + sorted list) | 1,467 | 36 ms | 55 ms | 249 ms | 0 |
| Calculators (EMI, affordability) | 1,416 | 44 ms | 53 ms | 74 ms | 0 |
| Lead capture (consent, dedupe, 15+ queries/tx) | 227 | 263 ms | 336 ms | 474 ms | 0 |
| Tracking redirect (click recorded) | 982 | 50 ms | 135 ms | 174 ms | 0 (all 302) |
| Mixed (70 % browse / 15 % calc / 10 % redirect / 5 % lead) | 1,152 | 33 ms | 60 ms | 469 ms | 0 |

After the runs the worker had drained the queue (91 jobs pending of 17k, i.e. keeping up). These numbers are *shared-machine, single-instance* figures: use them for relative comparisons and regression detection, not for sizing.

## What the load test found (and fixed)
| Finding | Evidence | Fix |
|---|---|---|
| `multer` imported but not declared as a dependency - the compiled app **crashed on boot outside the test runner** | first load-test run: every request failed | added dependency; script verifies imports vs `package.json` |
| Public lead capture serialised on the global audit-chain lock | lead capture 131 req/s, p50 467 ms | no audit-chain write on public events (the lead_events row is the evidence); chain reserved for privileged actions |
| Worker processed at most 20 jobs/s (fixed 1 s tick) -> 4,358 jobs backlog | jobs table after run | drain loop with bounded concurrency; idle sleep only when empty |
| Catalog reads CPU-bound (460 req/s) | browse scenario | 5 s in-process cache of public reads (cleared immediately by governed changes), CDN-friendly headers |
| Redirect throttle hard-coded | 48k 429s in the run | made configurable (`THROTTLE_REDIRECT_PER_MINUTE`) |
| Settings/consent read on every lead | profiling of the path | 3 s config cache, cleared on governed change |

## Query review
`EXPLAIN (ANALYZE)` of the hot queries (lead list/filters/dedupe/search, job claim, SLA scan, catalog list, link resolve, ledger/commission lookups, notification rate-limit) showed index use at 5.7k leads / 22k clicks / 17k jobs. Added: time-range indexes (BRIN on clicks, btree on conversions/attributions/commissions) for rollups and a partial index for "leads awaiting assignment". Re-check with a realistic data volume (tens of millions of clicks) before launch; at these sizes the planner correctly prefers sequential scans on small tables.

## Operating budgets (alert on these)
API p95 read < 300 ms, write < 800 ms (from `http_request_duration_seconds`); 5xx < 1 %; DB pool waiting = 0 for > 1 min is a saturation alert (`db_pool_connections{state="waiting"}`); oldest runnable job age < 60 s (`background_jobs_oldest_due_age_seconds`); dead letters = 0; slow-query log lines (> 500 ms) trending to zero.

## Plan to actually validate the target
1. Staging identical to production topology: >= 3 API instances behind the load balancer, >= 2 workers, managed PostgreSQL (primary + read replica), CDN in front of the public catalog, PgBouncer.
2. Add Redis-backed rate limiting first (limits are per process today).
3. Seed realistic volumes (>= 10 M clicks, 2 M leads) and run `scripts/k6-journeys.js`: normal -> peak -> 4000 req/s burst -> recovery, from outside the VPC.
4. Failure injection under load: kill an API instance, kill a worker, stall a partner endpoint, fail the primary DB over, block the SMS provider. Record: throughput, p50/p95/p99, error rate, CPU/memory per tier, DB connections, queue age, recovery time.
5. Pass criteria = the budgets above, held for 30 min at peak, with recovery < 5 min after each fault.
6. Only then update this file with the evidence; until then the claim stays "objective".
