# E8: communications (channels, preferences, orchestration, inbox, push, PWA)

PRD section 13. Backend: `src/integrations/messaging/`, `src/modules/notifications/{comms-policy,orchestrator}.service.ts`, `src/modules/cx/channels.controller.ts`. Frontend: `web/src/features/account/pages/Notifications.tsx`, `web/public/{sw.js,manifest.webmanifest,offline.html}`.

## Ports and adapters

| Channel | Port | Live adapter (production-shaped) | Simulator (dev/test only) |
|---|---|---|---|
| SMS | `SmsPort` (existing) | MSG91 | `SimulatorSms` |
| Email | `EmailPort` (existing) | none yet | `SimulatorEmail` |
| WhatsApp | `WhatsAppPort` (`send`, **`sendTemplate`**) | `WhatsAppCloudAdapter` (Meta WhatsApp Business Cloud API: template name + language + positional variables) | `SimulatorWhatsApp` |
| Push | `PushPort` | `WebPushAdapter` (Web Push + VAPID ES256, payload-less) | `SimulatorPush` |

Selection: `WHATSAPP_PROVIDER=simulator|cloud|none`, `PUSH_PROVIDER=simulator|webpush|none`.

- `validateEnv` refuses `simulator` in production; an unset value in production means `none` (channel disabled, the orchestrator falls back).
- `cloud` needs `WHATSAPP_ACCESS_TOKEN[_FILE]` and `WHATSAPP_PHONE_NUMBER_ID`; `webpush` needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY[_FILE]` (+ `VAPID_SUBJECT`). Secrets are never logged or echoed in errors.
- Simulators mark outbox records `simulated: true`, are listed on the admin System page (Adapters, "Simulator" badge) and on the Channel health tab, and the account UI shows "Simulated data - nothing real is delivered" next to a simulated channel.
- Push is payload-less: the service worker shows a generic "You have a new update" notification. No personal or financial detail transits the push service (RFC 8291 payload encryption is deliberately not implemented). Expired subscriptions (404/410) are revoked automatically.
- The live adapters are exercised only with mocked HTTP in `test/unit/messaging.spec.ts` (VAPID JWT verified against the public key). They have not been run against Meta or a real push service.

## Consent-bound channel preferences

`GET /account/channel-preferences`, `PUT /account/channel-preferences` (customers).

- Channels WHATSAPP, PUSH need an **explicit opt-in with proof**: the PUT must carry `explicit: true` and the SHA-256 `statementHash` of the exact statement text returned by the GET. The stored `channel_opt_ins.proof` holds the statement text, its hash, IP, user agent and time; the row is never overwritten (an opt-out sets `opted_out_at`; opting in again creates a new row).
- SMS and EMAIL are default-on for transactional, with explicit opt-out rows honoured; their marketing purpose additionally requires the existing `MARKETING_COMMS` consent (409 otherwise). SMS/EMAIL changes also mirror into `notification_preferences` for the older API.
- Security messages ignore preferences (unchanged).
- Delivery enforcement is in `NotificationsService.send()`: WhatsApp without an active opt-in is logged `SKIPPED: no whatsapp opt-in`.

## Quiet hours and NDNC

- Setting `comms.quiet_hours` `{enabled, startHour:21, endHour:8}` (IST, spans midnight). Marketing-category messages are **held, not dropped**: the log row stays `QUEUED` and the job `runAt` is the end of the window. Transactional and security messages are never held. Edit under Settings.
- NDNC hook: `CommsPolicyService.isOnNdnc(phoneBlindIndex)` reads setting `comms.ndnc_hashes` (list of blind-index hashes, approval-gated). Marketing SMS/WhatsApp to a listed number is skipped (`number on NDNC registry`). Replace the body with a registry/scrub adapter when one is contracted; nothing here is a live TRAI integration.

## Orchestration

`OrchestratorService.notifyUser(userId, { templateKey, vars, idempotencyKey, inApp?, channels?, purpose? })`.

1. Writes the in-app inbox row (if `inApp` given).
2. Tries channels in order WHATSAPP, PUSH, SMS, EMAIL (overridable): skips a channel with no adapter, opt-in, destination, active template, or when policy skips it, and continues to the next. The first channel that accepts the message wins.
3. Every attempt leaves a `notification_logs` row (`SENT`/`QUEUED`/`SKIPPED` with reason; push is logged synchronously with channel `PUSH`). It returns the list of attempts so callers/tests can see why a channel was passed over.
4. Inside one channel the existing provider chain and retry/dead-letter behaviour apply.

Not implemented: cross-channel fallback **after** an SMS/WhatsApp job dead-letters (fallback happens at selection time and within a channel). Delivery receipts/webhooks from Meta are not wired.

## Templates (admin)

Admin `Notifications` page: WhatsApp templates carry the **approved template id** (stored in `subject`, validated `^[a-z0-9_]{1,512}$`); body variables are sent positionally in the order of "Allowed variables". "New WhatsApp template" clones an SMS template. New tab **Channel health** (`GET /admin/channel-health`, `notifications:view`): 24h sent/failed/skipped/queued per channel, adapters with simulator flag, active opt-ins, push subscriptions.

## Inbox and push endpoints (customers)

| Route | Notes |
|---|---|
| `GET /me/notifications?unread&page&pageSize` | `meta.unread` always present. |
| `GET /me/notifications/unread-count`, `POST /me/notifications/read-all`, `POST /me/notifications/:id/read` | 404 for another user's id. |
| `GET /me/push-subscription` | `{available, simulated, publicKey, subscriptions}` |
| `POST /me/push-subscription` | `{endpoint (https), keys {p256dh, auth}}`; stored AES-GCM encrypted, deduped by SHA-256(endpoint), max 10 devices. |
| `DELETE /me/push-subscription` | Body `{endpoint}`. |
| `POST /me/push-subscription/test` | Sends a test through the normal pipeline (needs opt-in); 3/min. |

## PWA

`manifest.webmanifest` (standalone, theme `#0866D9`, 192/512 icons from the brand assets), `sw.js` and `offline.html`. The worker only: precaches the offline page and icons, serves the offline page when a page navigation fails, handles `push`/`notificationclick`. It caches no API responses and no account pages. It is registered in production builds only (`main.tsx`) and on demand when the customer enables browser notifications; if service workers are unsupported or blocked the SPA behaves exactly as before. `nginx.conf.template` serves `sw.js`, the manifest and the offline page with `no-cache`.

## Tests

`test/e2e/cx.e2e-spec.ts` (opt-in required, evidence stored, withdrawal, SMS opt-out, quiet hours hold, NDNC skip, marketing consent, push subscription + fallback, inbox privacy, channel health), `test/unit/messaging.spec.ts`, `web/e2e/e7-e11.spec.ts`, `web/src/lib/pwa/push.test.ts`.
