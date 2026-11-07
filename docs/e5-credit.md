# E5: Credit score and report

PRD section 10. Customer-facing soft-pull credit report with explainer, what-if simulator, improvement plan, history,
alerts and monthly monitoring. Code: `src/integrations/credit/`, `src/modules/credit/`, web `web/src/features/credit/`.

## Provider port and adapters

`CreditBureauPort` (`src/integrations/credit/credit.port.ts`): `pull(identity, opts) -> CanonicalCreditReport`.
Identity = name, DOB, PAN, mobile (supplied by the consenting customer, never stored in clear). The canonical report has
score 300-900, accounts (masked numbers, generic lender labels), enquiries (24m), 24-month payment history, utilisation,
age of credit and dues. Money is integer paise.

| `CREDIT_BUREAU_PROVIDER` | Behaviour |
|---|---|
| `simulator` (default in dev/test) | Deterministic synthetic report from a SHA-256 of `name|dob|pan|mobile` (+ a refresh counter so monthly refreshes drift). `simulated: true` in every payload; UI shows a "Simulated data" badge. **Refused by `validateEnv` in production.** |
| `http_generic` | Production-shaped skeleton: `POST {CREDIT_BUREAU_BASE_URL}/v1/soft-pull` with `Authorization: Bearer`, `Idempotency-Key`, 8 s timeout, https only, reply validated with zod. A per-bureau mapper (CIBIL, Experian, Equifax, CRIF) producing this canonical shape is the licensed-integration work still to do. NOT verified against a live bureau. |

Env: `CREDIT_BUREAU_PROVIDER`, `CREDIT_BUREAU_NAME`, `CREDIT_BUREAU_BASE_URL`, `CREDIT_BUREAU_API_KEY` or
`CREDIT_BUREAU_API_KEY_FILE` (secret mount wins), `VENDOR_HTTP_TIMEOUT_MS`. The key is a private field and is never logged
or echoed; vendor errors map to a generic 502/503.

## Consent, retention, deletion

* Purpose `CREDIT_BUREAU_SOFTPULL`, text from `ConsentVersion` (publish with `POST /admin/consent-versions`). In
  development a clearly marked `[DEV PLACEHOLDER]` text is created on first use; in production a missing text returns 503.
  Counsel must supply the real wording.
* A grant creates a `CreditConsent` (with ip, user agent and a text-hash artefact) and a `ConsentRecord`. A decline is
  recorded as a `ConsentRecord` only; no consent artefact, nothing is pulled. Consent to an older text version does not count.
* Withdrawal (`DELETE /me/credit/consent`, or declining while active): `withdrawn_at` set; with
  `credit.withdrawal_retention_days = 0` (default) reports, score snapshots and alerts are deleted in the same
  transaction (snapshots are append-only, so the purge flag `app.retention_purge` is set locally). With N > 0 the reports'
  `expires_at` becomes now + N days and the daily job removes them, then the orphaned history. Consent rows stay as evidence.
* Reports expire `credit.report_retention_days` (default 180) after fetch; the daily `credit.monitor` job purges them
  (skipped while `retention.legal_hold` is true).
* PAN/DOB are stored only inside the AES-GCM `payload_encrypted` (needed to refresh monthly). They are returned masked
  (`ABCxxxx34F`), never logged, and never appear in audit metadata.

## Settings (admin, `PUT /admin/settings/:key`)

| Key | Default | Meaning |
|---|---|---|
| `credit.min_pull_interval_days` | 30 | one pull per customer per interval; also the freshness window for `creditScoreBandFor` |
| `credit.force_refresh_allowed` | false | staff policy: allow a pull before the interval (approval required) |
| `credit.report_retention_days` | 180 | stored report lifetime |
| `credit.withdrawal_retention_days` | 0 | 0 = delete on withdrawal |
| `credit.monitoring_enabled` | true | monthly refresh and alerts |

## API (customer; `UserTypes('CUSTOMER')`, `Cache-Control: private, no-store`)

| Method + path | Notes |
|---|---|
| `GET /me/credit/consent` | state, current text + version, `simulated`, `declined` |
| `POST /me/credit/consent` `{granted, version}` | explicit grant or decline; stale version 409 |
| `DELETE /me/credit/consent` | withdraw + delete per policy |
| `POST /me/credit/report` `{pan, dob, name?}` | soft pull. 403 `CONSENT_REQUIRED`; 409 `REPORT_TOO_RECENT` with `nextEligibleAt`; throttled (`THROTTLE_CREDIT_PULL_PER_MINUTE`, default 5); advisory-locked so concurrent calls make one report |
| `GET /me/credit/report` | decrypted for the owner, PAN masked, audited (`credit.report_viewed`) |
| `GET /me/credit/history` | score snapshots (asc, max 60) |
| `POST /me/credit/simulate` `{actions[1..6]}` | what-if, see below |
| `GET /me/credit/plan` | ordered improvement actions |
| `POST /me/credit/plan/:actionId/reminder` `{inDays}` | schedules an in-app reminder job |
| `GET /me/credit/alerts`, `POST /me/credit/alerts/:id/read` | monitoring alerts |
| `GET /credit/guide` (public, static) | factor weights, bands, soft-pull text, dispute guide |

Admin (`credit:view_reports`): `GET /admin/credit/reports` (metadata + band only), `GET /admin/credit/customers/:customerPublicId`
(masked summary incl. score and factors; audited as `credit.admin_viewed`). There is no raw-payload or reveal endpoint.

## Transparent rule model (`credit.model.ts`, `rules-v1`)

Every output is labelled `ESTIMATE`. Factor weights shown (approximate, explanatory): payment history 35, utilisation 30,
credit age 15, mix 10, new enquiries 10. What-if rules, all monotonic:

* Utilisation penalty points, linear between knots (0%:0, 10%:0, 30%:25, 50%:60, 75%:100, 100%:120). Paying down from a to b gains `P(a) - P(b)`.
* Clearing dues: per overdue account 15/20/35/50/60 points by days past due (0 / <=30 / <=60 / <=90 / more), capped at 120; 60% is counted as immediate.
* New enquiries: first costs 6, each further 4, capped at 25.
* Closing an account: recomputed utilisation (for cards) minus 4 if it is the oldest active account (else 2), minus 5 if it is the last of its type.
* Result clamped to 300..900, shown with a +/-10 range, band change and a per-step explanation. Bands: Poor 300-549, Fair 550-649, Good 650-749, Very good 750-799, Excellent 800-900 (display bands, not a bureau classification).

The improvement plan reuses the model for impact ranges (0.6x to 1.2x of the modelled gain) and orders by maximum impact.

## Monitoring

`credit.monitor` (recurring, daily): for customers with active consent whose latest report is older than the interval,
re-pull using the identity inside the previous encrypted report, store a report and snapshot, and create `CreditAlert` +
`in_app_notifications` rows for: score drop of 15+ points (`SCORE_DROP`), unseen enquiries (`NEW_ENQUIRY`), unseen accounts
(`NEW_ACCOUNT`). Failures are logged without identity data and retried next day. The same job purges expired data.

## Eligibility hook

`CreditService.creditScoreBandFor(customerId): Promise<ScoreBand | null>` returns a band only when consent is active **and**
the latest report is within the freshness window; otherwise `null` (callers must not guess). Exported from `CreditModule`.

## Gaps / honest limits

* No live bureau is wired; `http_generic` is a skeleton. Bureau licensing, CIC onboarding and real consent text are external.
* Customer erasure (`/me/privacy-requests` DELETION) does not yet call the credit purge; withdrawing consent first achieves it.
* Premium/free report packaging, dark-web alerts and assisted bureau disputes are out of scope (dispute guide only).
