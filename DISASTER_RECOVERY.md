# Disaster recovery

**A backup that has not been restored is not a backup.** What has and has not been proven is stated plainly below.

## Objectives (proposed; confirm with the business)
RPO 5 minutes (managed PITR). RTO 1 hour for database loss, 15 minutes for loss of an API/worker instance or zone (stateless; autoscaled across zones).

## What must be protected
| Asset | Protection |
|---|---|
| PostgreSQL (everything: money, consent, audit, leads) | Managed service with automated daily snapshots + continuous WAL archiving (PITR), multi-AZ, encryption at rest with a customer-managed key, TLS, snapshots copied to a second region/account, retention >= 35 days, deletion protection. Backup storage private, never public. |
| `ENCRYPTION_KEY` and `JWT_SECRET` | Held in the secrets manager with versioning, plus an offline escrow copy under dual control. **Without `ENCRYPTION_KEY` every encrypted column (phones, emails, TOTP secrets, payout beneficiaries) is unrecoverable.** |
| Documents / exports / media | Private encrypted object store with versioning and lifecycle rules; cross-region replication for application documents. (Local disk is dev only.) |
| Audit log integrity | Ship `audit_logs` to an append-only external store continuously; `GET /admin/audit-logs/verify` after any restore. |
| Infrastructure definition | Infrastructure-as-code (not yet written for this project) so an environment can be rebuilt from scratch. |

## Restore procedures
1. **Instance/zone loss:** orchestrator replaces instances; nothing to restore. Check queue age; jobs in flight are re-claimed after 5 minutes.
2. **Logical corruption or bad deploy writing wrong data:** point-in-time restore to a NEW instance just before the event, validate there (reconciliation + audit verify + row counts), then either cut over or copy the affected rows back with reviewed SQL. Do not restore over production.
3. **Region/database loss:** restore the latest cross-region snapshot, replay available WAL, promote, repoint `DATABASE_URL`, run `prisma migrate deploy` (a no-op if the snapshot is current), then the verification list below. Webhooks from partners/payment providers retry; events are idempotent, so replays are safe.
4. After any restore: `GET /admin/audit-logs/verify`, `GET /admin/finance/reconciliation`, queue status, spot-check recent leads/payouts, and compare with the payment provider's settlement report before re-enabling payouts.

## Drill (implemented)
`pnpm backup-drill` (`scripts/backup-drill.ts`; runs in CI) takes a consistent snapshot of **every table** with `COPY ... BINARY` under a repeatable-read transaction, builds a brand-new database **from the migrations only**, loads the dump, resets sequences, and then checks: per-table row counts, the commission-ledger total, validated foreign keys, and the **audit hash chain**. It exits non-zero on any mismatch.

Evidence from this repository:
- Dataset with 82 tables / 623 rows (money-test data): restored in ~8 s; 13 audit entries verified; ledger total 30000 paise matched; no problems.
- Larger dataset (82 tables / ~463k rows, 68 MB dump): restored and verified in ~12 s.
- **Negative test:** after altering one audit row (trigger disabled by a superuser), the drill failed with `audit chain broken at id 1` - tampering is detected after restore.

Limits of this drill: it is logical, on a local PostgreSQL, with a superuser role; it does not exercise managed snapshots, WAL replay, cross-region copy, key management, object storage or the time to restore production-sized data. It complements, and does not replace, a quarterly restore test of the real managed backup into an isolated environment with the timings recorded here.

## Failure scenarios and expected behaviour
| Failure | Behaviour | Where tested |
|---|---|---|
| Database briefly unavailable | `/health/ready` 503 (no detail), API requests 5xx, jobs retry with backoff | resilience, health specs |
| Worker dies mid-job | job re-claimed after 5 min; handlers are idempotent | resilience spec |
| Partner down | retries, circuit breaker, dead letter + alert, no duplicates | leads, resilience specs |
| SMS/email provider down | fallback provider, retries, dead letter + alert | comms spec |
| Payment provider timeout | payout stays PROCESSING; re-dispatch with the same idempotency key | money spec |
| Duplicate/late webhooks | recorded, applied once or marked STALE | leads, money specs |
| Poison data row in click batch | row dropped and counted, rest persisted | resilience spec |
