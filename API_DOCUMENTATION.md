# API documentation

- Machine-readable: `docs/api/openapi.json` (OpenAPI 3, generated from the controllers by `pnpm openapi`; 228 paths / 262 operations at last generation). Interactive docs at `/api/docs` when `SWAGGER_ENABLED=true` (development only).
- Who may call what: `docs/api/AUTHORIZATION_MATRIX.md` (one row per route: access class, required permissions, step-up, principal types), generated from the same decorators the guards read and covered by a test.
- Base path `/api/v1` (URI versioning). Exceptions outside the prefix: `GET /r/:code` (tracking redirect), `/sitemap.xml`, `/robots.txt`, `/metrics`.

## Surfaces
| Prefix | Audience | Auth |
|---|---|---|
| `/products`, `/comparisons`, `/calculators`, `/content`, `/faqs`, `/leads`, `/consent`, `/redirects` | public website | none (rate limited) |
| `/customer/auth`, `/me` | customers | mobile OTP -> bearer token |
| `/portal` | affiliates & influencers | email + password -> bearer token |
| `/admin` | staff | password + TOTP -> bearer token; step-up for sensitive actions |
| `/webhooks/partners/:id/events`, `/webhooks/payments/:provider` | partners / payment provider | HMAC signature + timestamp |
| `/health/live`, `/health/ready` | orchestrator | none, no internals exposed |
| `/metrics` | Prometheus | static bearer token (absent if unset) |

## Conventions
- **Envelope:** success `{ "data": ..., "meta": { page, pageSize, total } }`; lists use offset pagination (max 100), event feeds (audit) use cursors.
- **Errors:** `{ type, title, status, code, detail?, correlationId }`. `detail` is a string, an array of validation messages, or an object for structured conflicts (e.g. `{ message, reasons: [...] }`). No stack traces or SQL. Send `X-Request-Id` (<=128 chars) or one is generated; it is echoed in the response and logs.
- **Validation:** unknown fields are rejected (400), so a client can never set `status`, `role`, `amount` or similar by adding a field.
- **Money:** integers in minor units (paise) in requests; **strings** in responses (BigInt-safe). Rates in basis points.
- **Idempotency:** `Idempotency-Key` (8-64 chars) on `POST /leads`: replays return the original reference; reuse with a different body is 422. Partner submissions, payouts, conversions and ledger entries are idempotent by server-side keys.
- **Auth headers:** `Authorization: Bearer <access token>`; refresh via the httpOnly cookie on `POST /auth/refresh`. Step-up: `POST /auth/step-up {code}` returns a fresh token when a route answers 403 `STEP_UP_REQUIRED`.
- **Status codes:** 400 validation, 401 unauthenticated, 403 forbidden (incl. step-up), 404 not found *or not yours*, 409 state conflict, 422 idempotency misuse, 429 throttled, 503 not ready / dependency not configured.
- **Caching:** public catalog/content responses are `Cache-Control: public` and identical for everyone; everything authenticated is uncached.

## Typical journeys
**Customer enquiry:** `GET /consent/LEAD_SUBMISSION/current` -> show text -> `POST /leads {productSlug, name, phone, consents:[{purpose, version, granted}], clickId?, promoCode?}` (202, returns a reference) -> optional OTP login -> `GET /me/leads`, `GET /me/applications`, upload documents `POST /me/applications/:id/documents/:docType`.

**Staff lead handling:** `GET /admin/leads?status=ASSIGNED` -> `POST /admin/leads/:id/reveal-contact` (audited) -> `POST .../contacts`, `.../followups` -> `POST .../status` -> `GET .../partner-options` (shows why each partner is/ isn't eligible) -> `POST .../submit-to-partner`.

**Publisher:** `POST /portal/register` -> staff verification/approval -> `POST /portal/auth/login` -> `GET /portal/campaigns` -> `POST /portal/campaigns/:id/apply` -> (admin approves) -> `POST /portal/links` -> `GET /portal/reports/summary` -> `POST /portal/payout-profile` -> `POST /portal/payouts`.

**Partner webhook:** `POST /webhooks/partners/:partnerPublicId/events` with header `X-Signature: t=<unix>,v1=<hex HMAC-SHA256 of "t.<raw body>" using the shared secret>` and body `{eventId, type, leadRef, partnerRef?, amountMinor?, reason?}` where type is one of ACCEPTED, APPLICATION_STARTED, APPLICATION_COMPLETED, APPROVED, REJECTED, DISBURSED, POLICY_ISSUED, CHARGEBACK. Replays and out-of-order events are safe; results are APPLIED / STALE / IGNORED / DUPLICATE.

**Payment callback:** `POST /webhooks/payments/:provider`, same signature scheme with `PAYMENTS_WEBHOOK_SECRET`, body `{eventId, providerRef, status: PAID|FAILED, amountMinor, utr?}`.

## Calculators
`POST /calculators/{emi,schedule,affordability,balance-transfer,term-cover}`, `GET /calculators/meta`. Every response carries `version`, `assumptions` and a disclaimer; inputs are bounded. `POST /calculators/premium` intentionally returns 501: there is no valid public model for premiums, only insurer quotes.
