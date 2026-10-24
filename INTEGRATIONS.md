# Integrations

The core never talks to a vendor directly: it calls **ports** (`src/integrations/ports.ts`). Real vendors are adapters bound at module level. **Today every adapter is a simulator or local disk**, so none of this is live-ready until you supply contracts, credentials and adapters.

| Port | Used for | Implementation today | Production status |
|---|---|---|---|
| `SmsPort` (`SMS_PROVIDERS`) | OTP, SMS notifications | `SimulatorSms` (dev/test) or `Msg91Sms` (`SMS_PROVIDER=msg91`, MSG91 Flow API, DLT template) | Production boot **rejects** `SMS_PROVIDER=simulator`. `Msg91Sms` is implemented to the published API and tested against a mocked HTTP layer only: **not verified against the live provider**. Production readiness lists any simulator SMS adapter. |
| `EmailPort` (`EMAIL_PROVIDERS`) | transactional email | 2 simulators (primary + backup to show fallback) | Same. |
| `WhatsAppPort` (`WHATSAPP_PROVIDERS`) | WhatsApp templates | simulator | Same; needs business API access. |
| `LeadSubmissionPort` (`LEAD_ADAPTERS`) | send a lead to a lender/insurer | `SimulatorLeadAdapter` (`simulate: ok|fail|timeout|reject`) | Simulator adapters are rejected in production. Each partner needs a real adapter and contract. |
| `PaymentPort` | initiate payouts | `SimulatorPayments` | Refuses in production. Needs a payout provider (e.g. a payments-API or bank file/H2H) and `PAYMENTS_WEBHOOK_SECRET`. |
| `StoragePort` | documents, exports, media | `LocalStorage` (disk) | Bind an encrypted private object store (S3-compatible); keep documents private, versioned, lifecycle-managed. |
| `MalwareScannerPort` | uploaded documents | `SimulatorScanner` (EICAR) | In production reports UNAVAILABLE, so uploads stay quarantined (`PENDING_SCAN`, not downloadable) until a real scanner (e.g. ClamAV) is bound. |

Not implemented at all: CAPTCHA, outbound analytics, CRM sync, affiliate-network postbacks, insurer quote APIs, credit-bureau, payment collection. Add them as new ports.

## Adding a partner integration (when an adapter exists)
1. Create the partner (`POST /admin/partners`), contract(s), approve it (two people).
2. Configure: `PUT /admin/partners/:id/integrations/LEAD_SUBMISSION {adapter, mode, config, secretRef, webhookSecret}` (needs `credentials:manage` + step-up). `secretRef` is a pointer into the secrets manager; `webhookSecret` is accepted write-only and stored encrypted. **Any reconfiguration switches the integration off.**
3. Activate: `POST .../activate` (partner must be APPROVED; LIVE needs `integrations:activate_live` and a `secretRef`).
4. Approve which products it may receive: `PUT /admin/partners/:id/products/:productId {approved, dailyCap}`.
5. Watch `GET /admin/integrations/health` (HEALTHY >= 95 % delivery over 24 h, DEGRADED >= 70 %, DOWN below, IDLE no traffic, DISABLED).

Config knobs per integration: `config.fields` (allow-list of customer fields sent: name, phone, email, city, requestedAmount, product), adapter-specific options. Defaults share name, phone, city, amount, product - **not email**.

## Delivery guarantees (partner leads)
At-least-once with idempotency: unique `(lead, partner)`, a stable idempotency key sent to the adapter, retries with exponential backoff and jitter (up to 6), per-partner circuit breaker (opens after 5 consecutive failures for 60 s), dead-letter state with an audit alert, and a re-check of consent/contract/switches at send time. A retry can never create a second submission.

## Inbound partner events
`POST /webhooks/partners/:partnerPublicId/events`: HMAC-SHA256 over `"<unix t>.<raw body>"` using the integration's webhook secret, +/-5 min clock window, unique `eventId`. A partner can only affect leads it was sent. Events are ranked; late or replayed ones are recorded as STALE. Mapping: ACCEPTED, APPLICATION_STARTED, APPLICATION_COMPLETED, APPROVED, REJECTED, DISBURSED (loans), POLICY_ISSUED (insurance), CHARGEBACK (reverses conversions). `amountMinor` on APPROVED/DISBURSED/POLICY_ISSUED supplies the basis for percentage commissions.

## Payment provider callbacks
`POST /webhooks/payments/:provider` signed with `PAYMENTS_WEBHOOK_SECRET`. `PAID`/`FAILED` per `providerRef`; amount must match; duplicates and conflicting later events are recorded, never applied twice.

## Testing without credentials
Use the simulators locally and in CI. Each adapter has a test mode; production must keep real integrations disabled until credentials, contracts and a successful sandbox verification exist. Do not scrape or call undocumented partner endpoints.
