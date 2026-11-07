# E12 Partner portal, feeds, SLA and billing (+ E13 affiliate extensions)

Scope: PRD sections 17 and 18. No schema changes: everything uses the `prd_wave1` tables (`partner_users`, `partner_api_keys`, `partner_sla_policies`, `partner_invoices`, `partner_statements`, `rate_feed_runs`) plus existing `webhook_events`, `leads`, `partner_submissions`, `loan_rate_slabs`, `approval_requests`.

Code: `src/modules/partner-portal/`, `src/modules/postbacks/`; web `web/src/features/partner-portal` (mounted at `/partner/*`), `web/src/features/partner-ops` (`/admin/partner-ops/*`).

## 1. Identity and isolation

* Principal type `PARTNER` (`users.type`). A user belongs to a partner through `partner_users` (role `OWNER | ADMIN | OPS | VIEWER`). Disabled memberships and non-`APPROVED` partners lose access on the next request (checked per request, not at login only).
* **The partner id is always derived from the token** (`PartnerContextService.resolve(userId)`). No `/partner/*` route accepts a partner id in path, query or body (unknown query params are rejected by the global `forbidNonWhitelisted` pipe). Objects of another partner answer **404**, never 403 (no probing). Covered by e2e tests for leads, documents, status updates, reveal, invoices, statements, feed runs, API keys, webhook deliveries, products and the machine API.
* All `/partner/*` routes carry `@UserTypes('PARTNER')`; `route-security.e2e-spec.ts` asserts it. Machine-API and login routes are the only public ones (see 6).

### Login (MFA like staff)
`POST /partner/auth/login {email,password}` -> `{mfaToken, mfa: 'ENROLL'|'VERIFY'}`, then the **shared** `POST /auth/mfa/enroll` and `POST /auth/mfa/verify` (same TOTP, replay protection, lockout, refresh-cookie as staff). The `DEV_STAFF_PASSWORD_ONLY` shortcut is deliberately **not** honoured for partners. Wrong password, staff account, customer account, disabled membership: identical `401`. Partner credentials do not work on `/auth/login` (staff only).

### Users
* Staff (`partners:portal_manage`): `GET/POST /admin/partners/:id/users` (create needs step-up), `POST .../:memberId/disable|enable` (step-up, ends sessions), `POST .../:memberId/resend-invite`.
* A new user has an unusable random password and receives the normal single-use password-reset email (`PARTNER` added to the resettable types). Enrols TOTP at first login.
* Owner self-service: `GET /partner/users`, `POST /partner/users {email,fullName,role: OPS|VIEWER}`, `POST /partner/users/:id/disable`. Owners cannot be disabled this way, nor yourself.

## 2. Partner API (`/api/v1/partner/*`, bearer = partner access token)

| Endpoint | Roles | Notes |
|---|---|---|
| `GET /partner/me` | all | role + partner |
| `GET /partner/dashboard?from&to` | all | received, accepted, in-progress, sanctioned, disbursed, rejected, SLA breaches, rejection reasons, acceptance / sanction / disbursal %, avg first response and decision TAT (hours). Cohort = leads routed in the period. |
| `GET /partner/leads?status&breached&q&page&pageSize` | all | only leads with a `partner_submissions` row for this partner. Name = initials (`R*** K***`), phone = `******1234`. Per-lead SLA timers. |
| `GET /partner/leads/:ref` | all | timeline (status events), shared fields, `allowedEvents` (monotonic state machine) |
| `POST /partner/leads/:ref/status` | OWNER/ADMIN/OPS | `{type, reason?, partnerRef?, evidence?, amountMinor?, idempotencyKey?}`; `CHARGEBACK` needs OWNER/ADMIN |
| `POST /partner/leads/:ref/reveal` | OWNER/ADMIN/OPS | contact reveal, see 3 |
| `GET /partner/leads/:ref/documents`, `POST .../documents/:docId/url` | list: all; url: write roles | see 3 |
| `GET /partner/sla` | all | policy + last-30-day metrics |
| `GET /partner/products` | all | **read-only** list of own products, headline rates and rate slabs (ACTIVE + DRAFT) |
| `GET /partner/feeds/template`, `GET/POST /partner/feeds`, `GET /partner/feeds/:id` | upload: OWNER/ADMIN | see 4 |
| `GET/POST /partner/api-keys`, `POST .../:id/revoke` | list/revoke: OWNER/ADMIN; create: OWNER | see 6 |
| `GET /partner/webhook`, `GET /partner/webhook/deliveries`, `POST .../:id/replay` | replay: write roles | see 5 |
| `GET /partner/invoices[/:publicId[/print]]`, `POST .../:publicId/dispute` | dispute: OWNER/ADMIN | drafts are invisible to partners |
| `GET/POST /partner/statements`, `GET /partner/statements/:id` | upload: OWNER/ADMIN | see 7 |
| `GET/POST /partner/users`, `POST /partner/users/:id/disable` | OWNER (invite/disable), ADMIN (list) | |

## 3. Privacy: inbox masking, reveal, documents

* The consent scope of a lead for a partner is `partner_submissions.shared_fields` (what was disclosed at submission). Nothing beyond it is ever returned.
* **Reveal** requires: lead owned by the partner, partner stage >= `PARTNER_ACCEPTED` (not rejected), `phone` or `email` in `shared_fields`, write role. Returns only the shared fields (name only if `name` is shared). Writes a `lead_events` `CONTACT_REVEALED` row (provenance `PARTNER`) and an audit entry; capped at 200 reveals per user per day.
* **Documents** require `documents` in `shared_fields`, an application, stage >= accepted, status `UPLOADED|VERIFIED`. Download is a short-lived HMAC-signed URL from the existing `SignedUrlService`; every issuance is audited.

## 4. Rate feeds

`POST /partner/feeds {csv}` (CSV <= 1 MB, <= 2000 rows; template at `GET /partner/feeds/template`): columns `productPublicId,rateBps,feeBps,minAmountMinor,maxAmountMinor,minTenureMonths,maxTenureMonths,minScore,maxScore,effectiveFrom`. Every row is validated (zod) and the product must belong to **the caller's partner** (anything else reads "unknown product for your account"). The run (`rate_feed_runs`) ends `SUCCEEDED | PARTIAL | FAILED` with a row-level error list and a 25-row preview; the file is stored via the storage port. **Nothing is live.**
Staff (`feeds:manage`): `GET /admin/partner-ops/feeds[/:id]`, `POST .../:id/apply` (**step-up**; creates `loan_rate_slabs` rows in `DRAFT`, version = next per product; a run applies once, rows with errors are skipped) or `POST .../:id/reject {note}`. DRAFT slabs then follow the normal catalogue review/publish.
Note: the generic `/admin/imports` pipeline only knows `PRODUCTS` and `PARTNERS` kinds, so rate slabs use this dedicated pipeline with the same conventions (staged file, per-row validation, preview, staff commit with step-up, audit).

## 5. Status ingestion and the webhook console

Portal and API-key status updates call the **same** `PartnerWebhookService.handle` as signed webhooks: unique `(source=partner:<id>, eventId)` idempotency, monotonic `PARTNER_RANK` (late / out-of-order events are `STALE`), application sync, conversions and hooks. Event ids are `portal:<key>` / `api_key:<key>` (the client sends `idempotencyKey`, default random). `lead_events.metadata.via` records `WEBHOOK | PORTAL | API_KEY` and the acting user/key; `evidence` carries the partner's evidence text. Staff and partner therefore see the same lead status by construction (e2e-tested through all three channels).
`GET /partner/webhook` shows the endpoint URL, whether a signing secret is configured (never the secret), event types and signature format. `GET /partner/webhook/deliveries` lists `webhook_events` for the partner; `POST .../:id/replay` re-applies the stored event (`PartnerWebhookService.replay`): safe because of the state machine.

## 6. API keys and machine API

`PartnerApiKey`: key = `fpk_<8 hex>_<43 char secret>`; the **full key is returned once**, `prefix` is the public lookup id, `hash` = sha256(key). Scopes: `leads:read`, `leads:write`, `hmac:required`. Max 10 active keys per partner, optional expiry, revocation immediate. Create/revoke are audited. Staff overview/revoke/create: `/admin/partner-ops/api-keys` (step-up).

Machine API (public to the JWT guard; authenticates by key): base `/api/v1/partner/api/v1`
* `GET /leads?updatedSince=<ISO>&limit<=200` -> `{data:[{ref,status,vertical,partnerRef,submittedAt,requestedAmountMinor,outcomeAmountMinor,updatedAt}], meta:{nextUpdatedSince}}` (no customer data at all)
* `POST /leads/:ref/status` same body as the portal (idempotent via `eventId`/`idempotencyKey`).
* Auth `Authorization: Bearer <key>`; same 401 for every failure; 403 for a missing scope; 404 for foreign leads.
* Rate limit: per key 120 req/min (`PARTNER_API_RATE_PER_MINUTE`, in-process window) on top of the controller IP throttle (shared Redis store when configured).
* HMAC option: keys with scope `hmac:required` must also send `X-Signature: t=<unix>,v1=<hmac-sha256 of "t.rawBody">` signed with the partner's **webhook secret** (we only store the key hash, so the key itself cannot sign); GET signs the empty body (`"<t>."`). 300 s clock skew.

## 7. Billing

Terms live in `PartnerContract.terms.billing` (the contract effective in the month):
```json
{ "billing": { "model": "CPL | CPA | PCT_DISBURSAL", "rateMinor": 50000, "pctBps": 125, "trigger": "DISBURSED | APPROVED", "gstBps": 1800 } }
```
* `CPL`: one line per lead delivered in the month (`partner_submissions.sent_at`, status SENT/ACCEPTED).
* `CPA`: one line per lead whose first PARTNER event to `DISBURSED/POLICY_ISSUED` (or `APPROVED_BY_PARTNER`) falls in the month.
* `PCT_DISBURSAL`: `outcomeAmountMinor * pctBps / 10000`, half-up in integer paise (BigInt). Leads without a reported amount are excluded and listed as warnings. Leads whose conversion was reversed by a chargeback are excluded (warning).
* GST = half-up(amount * gstBps / 10000). Invoice `lines` JSON: `{leadRef,event,date,basisMinor,amountMinor}`; money is paise strings in API responses.

Flow (staff, `partners:portal_manage`): `POST /admin/partner-ops/invoices/generate {partnerId,period:'YYYY-MM'}` (replaces the DRAFT; 409 if issued) -> `POST .../invoices/:id/request-issue` (**step-up**; creates an approval of type `partner_invoice.issue`) -> a **different** staff member approves on `/admin/approvals/:id/approve` (step-up; maker != checker enforced by the approvals engine) -> `ISSUED`. Then `POST .../invoices/:id/status {to: PAID|VOID|DISPUTED}` (step-up). Partners see issued invoices, an HTML print view (`.../print`, no PDF; fetched with the bearer and opened from a blob URL) and can dispute.
**Statements**: partner uploads `POST /partner/statements {period,csv}` with `leadRef,amountMinor`; the server reconciles against that month's invoice lines: `AMOUNT_DIFF`, `ONLY_IN_INVOICE`, `ONLY_IN_STATEMENT`, net difference; status `MATCHED | MISMATCHED`. Staff: `GET /admin/partner-ops/statements`, `GET .../:id` (recomputed), `POST .../:id/resolve {note}` -> `RESOLVED`.

## 8. SLA

`PUT /admin/partner-ops/partners/:id/sla {firstResponseHours,decisionHours,dailyLeadCap,monthlyLeadCap}` (null = none). Timers start at `partner_submissions.sent_at` (fallback created_at): first response = first PARTNER event; decision = approve / reject / disburse. States `OPEN | DUE_SOON | BREACHED | MET | MET_LATE | NONE`; leads that left the partner phase (lost, closed...) do not breach. The caps are stored for routing (`partner-routing.service` already reads the partner contract caps; wiring SLA-policy caps into routing is a follow-up).

## 9. Admin UI

`/admin/partner-ops` (overview + SLA editor), `/users`, `/keys`, `/feeds`, `/invoices`, `/recon` (permissions `partners:portal_manage`, `feeds:manage`; no new permission strings). Partner UI: `/partner/login`, `/partner/{dashboard,leads,leads/:ref,sla,products,feeds,integration,invoices,statements,team}`.

## 10. E13 affiliate extensions

* **Sub-IDs**: `sub1..sub3` accepted in the link `utm` object (same `[A-Za-z0-9_.-]{1,60}` rule, others rejected), stored in `tracking_links.utm` JSON (no column needed), appended to the landing URL by the redirect, echoed in postbacks. Link builder in the portal has a Sub-IDs group. *Per-click* sub-IDs are not stored (`click_events` has no JSON column); a per-click tag would need a column (see report).
* **Postback** per publisher: `PUT /portal/postback {url,method:GET|POST,enabled,rotateSecret?}` (secret `pbs_...` shown once, stored AES-GCM encrypted in `system_settings` key `publisher.postback.<publisherId>`, because `publishers` has no column for it), `GET /portal/postback`, `GET /portal/postback/deliveries`, `POST .../deliveries/:id/retry`. Fired from the existing `ConversionHooks.onValidated` hook by enqueueing job `postback.deliver` (max 6 attempts, exponential back-off from 30 s, then dead-letter). Params: `conv,type,status,ref,ts,click_id?,sub1..3?,sig` (**no PII**); `sig = hex HMAC-SHA256(secret, params sorted by name, "k=v" joined by "&", excluding sig)`. The URL's own query is preserved. Delivery log = `webhook_events` source `postback:<publisherId>`, event `conv:<conversionId>`, result `DELIVERED | RETRYING | FAILED`. SSRF: in production the URL must be https and resolve to a public address; redirects are not followed; 5 s timeout.
* `GET /portal/reports/timeseries?from&to&campaignId` (daily valid clicks, attributed leads, valid conversions; SQL aggregates, UTC) with a chart + table on `/portal/insights`.
* `GET /portal/creatives`: approved creatives of campaigns the publisher is an approved participant in (read only).

## 11. Simulated vs real

Nothing in this epic calls an external vendor. The e-mail invitation uses the existing notification service (simulator in development). Postbacks are real HTTP calls to the publisher's URL. No lender or insurer data was invented; dev sample partners stay `[DEV SAMPLE]`.

## 12. Tests

`test/e2e/partner-portal.e2e-spec.ts` (isolation, MFA login, masking/reveal/documents, ingestion consistency across channels, SLA, API keys/HMAC/rate limit, feeds, invoices + maker-checker, reconciliation, users), `test/e2e/affiliate-ext.e2e-spec.ts` (sub-IDs, signed postbacks, retries, dead-letter, series, creatives), `test/e2e/route-security.e2e-spec.ts` (updated allow-list, PARTNER binding, step-up list), `test/unit/partner-sla.spec.ts`, `web/e2e/e12-partner.spec.ts`, a11y for `/partner/login`.
