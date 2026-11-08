# E6: KYC, Account Aggregator, e-sign, e-mandate

PRD section 11. Per-application verification journey. Code: `src/integrations/kyc/`, `src/integrations/vendor-ports.module.ts`,
`src/modules/application-journey/`, web `web/src/features/journey/`. Uses the existing `kyc_records`, `account_aggregator_consents`,
`bank_statement_analyses`, `esign_requests` and `mandate_requests` tables (no schema change).

## Ports

`src/integrations/kyc/kyc.ports.ts`: `DigiLockerPort`, `PanVerificationPort`, `VideoKycPort`, `PennyDropPort`,
`AccountAggregatorPort`, `ESignPort`, `MandatePort`. Every result carries `simulated`. Raw identifiers never come back:
DigiLocker returns masked fields only (last 4 of Aadhaar, birth year, state), PAN comes back masked, AA returns derived figures only.

| Env | Adapter |
|---|---|
| `KYC_PROVIDER` = `simulator` / `http_generic` | DigiLocker, PAN, video KYC, penny-drop |
| `AA_PROVIDER`, `ESIGN_PROVIDER`, `MANDATE_PROVIDER` | Account Aggregator, e-sign, e-NACH / UPI AutoPay |

Each has `<NAME>_BASE_URL` (https), `<NAME>_API_KEY` or `<NAME>_API_KEY_FILE`; shared `VENDOR_HTTP_TIMEOUT_MS`.
`validateEnv` rejects any simulator in production and requires `KYC_WEBHOOK_SECRET` there. Simulators are stateless; the web
app's `/account/simulated-provider` page stands in for the vendor and returns a code / hint. Real adapters ignore hints and
ask the vendor. The `http_generic` adapters speak a small canonical JSON contract (paths under `/v1/digilocker`, `/v1/pan`,
`/v1/video-kyc`, `/v1/bank/penny-drop`, `/v1/aa`, `/v1/esign`, `/v1/mandates`), validate replies with zod, and are NOT verified
against any live vendor. All adapters appear in Admin > System status adapters (kinds `credit-bureau`, `digilocker`,
`pan-verification`, `video-kyc`, `bank-penny-drop`, `account-aggregator`, `e-sign`, `e-mandate`) with the simulator warning in production.

## Consent

Purposes `KYC_VERIFICATION` and `ACCOUNT_AGGREGATOR_ANALYSIS` (versioned `ConsentVersion`; dev placeholder text, real text in production).
`GET/POST /me/journey-consents`. PAN, DigiLocker, video KYC, bank and AA steps return 403 `CONSENT_REQUIRED` without it.

## Customer API (`/me/applications/:id/...`, `:id` = application publicId; not yours = 404)

| Path | Behaviour |
|---|---|
| `GET journey` | checklist + masked state of everything |
| `POST kyc/pan {pan, name?}` | verified => `VERIFIED`; repeat of the same PAN returns the same record |
| `POST kyc/digilocker`, `POST kyc/digilocker/:kycId/return {code}` | start returns `redirectUrl`; return completes. Replays cannot change a terminal record |
| `POST kyc/video`, `POST kyc/video/:kycId/return {hint?}` | session URL (simulated placeholder page in dev) |
| `POST kyc/bank {accountNumber, ifsc, name?}` | penny-drop + name match >= 70 |
| `POST aa/consent {handle}`, `.../:aaId/return`, `.../:aaId/fetch`, `DELETE aa/consent/:aaId` | consent -> ACTIVE -> derived figures -> revoke |
| `POST esign`, `POST esign/:rid/return` | SENT -> SIGNED / DECLINED / EXPIRED / FAILED |
| `POST mandate {kind, maxAmountMinor, bankName?, accountLast4?}`, `.../:mid/return`, `DELETE mandate/:mid` | ENACH / UPI_AUTOPAY; bank label from the verified penny-drop if not supplied |

DTOs are whitelisted and forbid unknown fields, so an Aadhaar number is refused (400) everywhere. Start endpoints are throttled.
Starting again within 15 s returns the in-flight attempt (double-click safety); later it expires the old attempt and begins a new one.
Steps need an open application (STARTED..APPROVED); closed ones return 409.

## State machines (`journey.state.ts`, persisted)

* KYC: PENDING -> IN_PROGRESS -> VERIFIED | FAILED | EXPIRED (VERIFIED -> EXPIRED only; terminal states never move)
* e-sign: PENDING -> SENT -> SIGNED | DECLINED | EXPIRED | FAILED
* mandate: PENDING -> REGISTERED -> ACTIVE; PENDING/REGISTERED -> FAILED; PENDING/REGISTERED/ACTIVE -> CANCELLED
* AA consent: PENDING -> ACTIVE | REJECTED | REVOKED | EXPIRED; ACTIVE -> REVOKED | EXPIRED

Moves are compare-and-set (`UPDATE ... WHERE status = <from>`); the same target state is a no-op; illegal moves are `STALE` from webhooks.
While an AA consent is PENDING, `consent_id` holds the vendor consent *handle*; it is replaced by the artefact id on approval.

## Webhooks

`POST /webhooks/kyc/:provider` (public, signed like partner webhooks: `x-signature: t=<unix>,v1=<hmac-sha256("t.rawBody")>`,
300 s skew, constant-time compare, secret `KYC_WEBHOOK_SECRET`; dev/test fall back to a built-in dev secret). Body:
`{eventId, type: KYC_STATUS|AA_CONSENT|AA_DATA_READY|ESIGN_STATUS|MANDATE_STATUS, providerRef, status?, consentId?, failureReason?}`.
Idempotent through `webhook_events (source = vendor:<provider>, eventId)`: duplicates return `DUPLICATE`; unknown refs `IGNORED`; illegal/late
moves `STALE`; a handler error removes the dedupe row so the vendor's retry is processed.

## PII

* PAN and bank account numbers live only in `kyc_records.payload_encrypted` (AES-GCM); DigiLocker fields likewise. `masked_summary` holds display-safe values (`ABCxxxx34F`, `xxxx xxxx 1234`, `xxxx9012`). AA handle is encrypted with a blind index. No Aadhaar number is ever accepted or stored.
* Session URLs are visible to the owner only; admin views strip them.
* Audit entries (`kyc.*`, `aa.*`, `esign.*`, `mandate.*`) carry ids and statuses, never identifiers.

## Admin (masked only)

`GET /admin/kyc?status&kind&page` and `GET /admin/applications/:id/journey` need `kyc:view`; the journey read is audited
(`journey.admin_viewed`). There is intentionally no reveal endpoint.

## Gaps / honest limits

* Document vault, OCR, co-applicant and employer verification (rest of PRD section 11) are not part of this delivery.
* The checklist is advisory: finishing it does not itself change the application status (that stays partner-driven).
* Real vendor mappers (DigiLocker partner, Aadhaar eSign ASP, NPCI sponsor-bank e-NACH, RBI AA TSP) are not built.
* `scripts/dev-make-application.ts` is a dev/E2E-only helper that gives a customer an open application.
