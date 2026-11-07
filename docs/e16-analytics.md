# E16 Analytics events and experimentation (basics)

Scope: PRD section 21 (event taxonomy, consent-aware tracking, funnel reporting, A/B tests). Code: `src/modules/product-analytics/`, `web/src/lib/analytics.ts`, `web/src/features/admin-analytics/`. Tables: `analytics_events` (append-only), `experiments`, `experiment_assignments` (append-only), all from migration `prd_wave1`; no schema change.

## 1. Privacy model

* **Opt-in only.** The client sends nothing unless the visitor pressed Accept in the cookie banner, and never when the browser sends Do-Not-Track. The server enforces it as well: `consent` must be `ANALYTICS` or `ALL` and there must be an anonymous id, and `DNT: 1` drops the batch. Dropped batches answer `202 {accepted:0, dropped:'no_consent'|'dnt'}` and store nothing.
* **No PII.** The anonymous id is a random per-browser id kept in `localStorage` (`fp_aid`, created only after consent, deleted when the visitor later rejects) and stored on the server only as a keyed HMAC (`session_hash`). Public intake never links a customer id. Props are a flat map (<= 16 keys) of short scalars; keys must match `^[a-z][a-z0-9_]{0,31}$` and must not look like PII (phone, email, name, pan, aadhaar, dob, address, otp, token, income...), string values > 64 chars, containing `@` or 9+ digits are dropped. The response reports `scrubbedProps` so a buggy client is visible without echoing values.
* Page views carry only the path (never the query string, which can hold reset tokens) and skip `/admin`, `/partner`, `/portal`, `/account`, `/login`, `/reset-password`. `utm_source` is sent as `source` if it is a short slug.

## 2. Intake API

`POST /api/v1/events` (public, `202`, throttled `THROTTLE_EVENTS_PER_MINUTE`, default 60/min/IP):
```json
{ "anonId": "<16-64 url-safe chars>", "consent": "ANALYTICS", "events": [ { "name": "product_view", "props": { "category": "personal_loan", "lender": "x" } } ] }
```
1-25 events per batch; unknown fields or event names -> `400` (DTO whitelist, `name` is validated against the taxonomy). Names (PRD appendix B): `visit, search, category_view, product_view, compare_add, calculator_use, eligibility_start, otp_sent, otp_verified, consent_given, eligibility_complete, offer_view, offer_select, application_start, kyc_complete, doc_upload, application_submit, partner_status, disbursal, policy_issued, renewal_due, support_contact, complaint` plus `experiment_exposure` (extension, see 4). Server time is used for `at` (client clocks are not trusted).

Suggested props: `source`, `category`, `lender`, `product` (slugs/names, never ids of people), `path`, `step`, `result_count`, `amount_band`, `experiment`, `variant`. `source`, `category`, `lender`, `product` drive the admin splits.

## 3. Web client (`web/src/lib/analytics.ts`)

`track(name, props)` queues in memory (flush at 10 events or 4 s, `sendBeacon` on page hide, fetch `keepalive` fallback, max 100 queued), `initAnalytics(router)` adds the router-level page-view hook (called once in `main.tsx`), `hasConsent()`, `anonId()`, `forgetAnonId()`. Wired minimally: route views (`visit`) and `consent_given` when Accept is pressed; the cookie banner calls `forgetAnonId()` on Reject. Other agents add their own `track('offer_select', {...})` calls where the user acts; the function is safe everywhere (no-op without consent, never throws).

## 4. Experiments

* Admin (`experiments:manage`): `GET/POST /admin/experiments`, `GET/PUT /admin/experiments/:key`, `POST .../:key/status {DRAFT->RUNNING->PAUSED<->RUNNING->COMPLETED}`, `GET .../:key/results?goal=<event>`. Keys are lowercase slugs; 2-6 variants; weights are integers that total 10000 bps; variants are editable only while `DRAFT`; at most 10 experiments running.
* Assignment: `GET /api/v1/experiments/:key/assignment?anonId=...&consent=ANALYTICS` (public, throttled): `bucket = HMAC(key + anonId) mod 10000` mapped over the cumulative weights, so the same visitor always gets the same variant on every call and device that shares the id (unit-tested as a pure function; distribution tested over 400 ids). Not-running experiments return the first variant (`running:false`). The assignment row is stored (insert-only, `ON CONFLICT DO NOTHING`) **only** with analytics consent and no DNT; otherwise the answer is computed and nothing is stored.
* Client: `useExperiment(key, fallback='control')` returns `{variant, ready}`; without consent there is no id, so it returns the fallback immediately and calls nothing. Exposure: the hook sends one `experiment_exposure {experiment, variant}` per page load, only for running experiments.
* **Guardrails**: sample-ratio check (chi-square at p<0.001 against the weights; flagged when >= 100 assignments) in `results`; exposure-to-goal conversion per variant (goal must be a taxonomy event, default `application_submit`, measured on exposed sessions after first exposure); never test pricing, eligibility decisions or consent wording; variants frozen while running; assignments only for consenting visitors; every state change audited. Holdouts are not implemented (use a variant with the control behaviour).

## 5. Admin analytics (`/admin/analytics`, permission `reports:view`)

All aggregation is server-side SQL over `analytics_events` / operational tables:
* `GET /admin/analytics/funnel?from&to&source&category`: distinct sessions per funnel step (`visit, product_view, eligibility_start, otp_verified, offer_view, offer_select, application_submit, disbursal`), % of first and previous step, **drop-off table**, splits by source, category and day. Range <= 366 days, default last 30.
* `GET /admin/analytics/top`: top lenders and products by sessions at offer/application/disbursal steps.
* `GET /admin/analytics/lead-quality`: per-lender received / accepted / sanctioned / disbursed / rejected and rates from `partner_submissions` joined to `leads` (authoritative, not event-based).
Event-based numbers only include opted-in visitors and therefore understate traffic; the UI says so.

## 6. Gaps / follow-ups

* Event partitioning/CDC to a warehouse, cohort retention, CAC/LTV, SEO, multi-touch attribution, personalisation: not in this slice. `analytics_events` PK `(id, at)` is partition-ready.
* Retention of `analytics_events` is governed by the existing retention job (not changed here).
* Server-side events (`partner_status`, `disbursal`, `policy_issued`) are not yet emitted by the backend; the intake and taxonomy support them.
