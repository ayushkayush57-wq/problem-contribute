# Runbooks

Common first steps: note the time, copy the `correlationId` of a failing request (`X-Request-Id`; it is in every log line), check `GET /admin/system/status` and `GET /admin/integrations/health`, check recent deploys.

## 1. Database failure / saturation
**Symptoms:** `/health/ready` 503, 5xx spike, `db_pool_connections{state="waiting"}` > 0, slow-query warnings.
1. Managed console: failover status, CPU, connections, storage, locks. 2. If connections exhausted: scale PgBouncer / reduce `DB_POOL_MAX` or replicas; find idle-in-transaction sessions. 3. Slow queries: read the `SlowQuery` log lines (statement text only), `EXPLAIN (ANALYZE, BUFFERS)` them; kill runaway sessions (the 30 s statement timeout already limits damage). 4. If the primary is lost: managed failover; on data loss use DISASTER_RECOVERY.md. 5. After recovery: queue drains by itself; run reconciliation and audit verify.

## 2. Queue backlog / dead letters (replaces "Redis failure": there is no Redis)
**Symptoms:** `background_jobs_oldest_due_age_seconds` > 60, `background_jobs{status="DEAD"}` > 0.
1. `GET /admin/reports/operations` -> dead-letter list with `lastError`. 2. Backlog with healthy workers: add workers (safe: SKIP LOCKED). No workers: check the worker deployment (API instances do not process jobs unless `WORKER_ENABLED=true`). 3. One queue failing: look at the adapter (see runbook 3/4). 4. Dead letters: fix the cause, then re-enqueue by resetting the row (`status='PENDING', attempts=0, run_at=now()`) through a reviewed SQL change; partner submissions are idempotent so a re-run cannot duplicate.

## 3. Partner API outage
**Symptoms:** integration health DOWN/DEGRADED, `partner_submissions` FAILED/PENDING with `circuit open`.
1. Confirm with the partner. 2. Do nothing destructive: retries continue with backoff and a circuit breaker; leads are not lost. 3. If prolonged, disable the integration (`DELETE .../integrations/LEAD_SUBMISSION/activate`) so staff see "not eligible" instead of queueing, tell sales to hold, and re-enable afterwards. 4. After recovery watch dead letters; re-run as in runbook 2.

## 4. SMS / email / payment provider outage
SMS: OTP login fails for customers (503) - communicate; consider enabling the backup provider. Email/notifications retry and fall back; check `notification_logs` DEAD. Payments: payouts stay PROCESSING; do **not** re-approve; use `POST /admin/payouts/:id/retry-dispatch` (same idempotency key) after recovery; reconcile with the provider's statement.

## 5. Failed deployment
1. Stop the rollout. 2. Redeploy the previous image digest (schema is backward compatible by policy). 3. If a migration was the cause: fix forward; do not edit applied migrations. 4. Post-incident: add the missing test.

## 6. Credential / secret rotation
- **Partner webhook secret:** `PUT /admin/partners/:id/integrations/:kind` with the new `webhookSecret` (integration switches off), agree the cut-over with the partner, re-activate. 
- **Payments webhook secret:** change in the secrets manager and at the provider simultaneously; callbacks in between are rejected and the provider retries.
- **`JWT_SECRET`:** rotate -> all staff/customers/publishers must sign in again. 
- **`ENCRYPTION_KEY`:** **no rotation tooling exists.** Do not change the value; plan a re-encryption migration before attempting it.
- **Database password / metrics token:** rotate in the secrets manager, rolling restart.
- Suspected leak of any secret: treat as a security incident (runbook 8).

## 7. Data restoration
See DISASTER_RECOVERY.md. Always restore to a new instance first; validate with reconciliation + audit verify.

## 8. Security incident
1. Contain: disable affected users (`PATCH /admin/users/:id/disable` kills sessions), suspend publishers, revoke links, deactivate integrations, flip the compliance switches off (approval needed - have a second approver ready). 2. Preserve: do not delete logs; export `audit_logs` and authentication events. 3. Scope: `GET /admin/audit-logs?actorId=...`, PII reveal/export events (`pii.*`, `export.*`), `REFRESH_REUSE` events. 4. Assess whether personal data was exposed -> breach notification duties (DPDP/RBI/IRDAI/CERT-In) with counsel. 5. Rotate secrets (runbook 6); to force everyone to sign in again rotate `JWT_SECRET`. 6. Post-mortem and tests.

## 9. Payment reconciliation failure
`GET /admin/finance/reconciliation` returns issues: 
- `PAID_WITHOUT_PROVIDER_CONFIRMATION`: payout marked paid without a matching signed callback - freeze payouts, compare with the bank/provider statement, correct via an approved ledger adjustment and an audit note; investigate who had DB write access.
- `CONFIRMATION_TOTAL_MISMATCH` / `RELEASE_TOTAL_MISMATCH` / `RESERVE_MISMATCH`: ledger and commission records disagree - never edit; find the missing/extra entry from `commission_ledger` + `audit_logs`, and post a corrective entry through approvals.
- `CONVERSION_WITHOUT_COMMISSION`: a worker/job failed; check dead letters, re-enqueue `conversion.validated`.
- `PAYOUT_STUCK_PROCESSING` (> 3 days): ask the provider; use retry-dispatch if no providerRef exists.

## 10. Suspected fraud (traffic or leads)
Pause the campaign (`POST /admin/campaigns/:id/pause`) or suspend the publisher (links die immediately); reverse affected conversions (`POST /admin/conversions/:id/reverse`, step-up) - commissions reverse automatically and, if already paid, become a negative balance recovered from future earnings; review `GET /admin/reports/traffic-quality`.

## 11. Consent text change
Publish the new version (`POST /admin/consent-versions`); consent given for the old text stops counting for new partner transfers. Brief support and communicate to the website team: the form must display the new text and send its version number.
