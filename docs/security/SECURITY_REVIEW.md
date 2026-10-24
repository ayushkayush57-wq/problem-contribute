# Security review (self-assessment, Phase 10)

Scope: this repository's backend. Method: design review against OWASP API Security Top 10 (2023) and ASVS L2 chapters, structural tests over the route inventory, dependency audit, abuse-case tests, load-test observations. **No independent penetration test has been done** (the adversarial audit below is the authors' own, automated). "Evidence" names the spec in `test/e2e`.

## OWASP API Security Top 10 (2023)
| # | Risk | Position | Evidence |
|---|---|---|---|
| API1 | Broken object-level authorisation | Row scope in services; foreign ids answer 404; publishers/customers scoped by the authenticated principal, never by a client id | leads, growth, money, comms |
| API2 | Broken authentication | Argon2id, mandatory TOTP, session-bound short JWT, refresh rotation + reuse detection, lockout, OTP controls | auth, customers |
| API3 | Broken object property level authorisation | Whitelist DTOs reject unknown fields; public projections are explicit (no internal ids/notes); lists mask PII; publishers see no personal data | catalog, growth |
| API4 | Unrestricted resource consumption | Per-route throttles (per process), body limit, pagination caps, statement timeout, upload/export/import caps, daily reveal cap, bounded queues | hardening |
| API5 | Broken function-level authorisation | Deny-by-default guards, exact public allow-list, every admin route has a permission, step-up coverage, principal-type binding - asserted structurally | route-security |
| API6 | Unrestricted access to sensitive business flows | OTP/lead/ticket/payout-profile limits, dedupe, idempotency, click velocity flags, self-referral rule, caps and budgets | customers, leads, growth, comms |
| API7 | SSRF | No endpoint fetches caller-supplied URLs; destinations come only from stored, validated paths | growth (redirect) |
| API8 | Security misconfiguration | Boot-time env validation with production guard rails; helmet/HSTS; CORS allow-list; Swagger off in production; non-root image; uniform errors | unit env spec, hardening |
| API9 | Improper inventory management | Generated OpenAPI + authorisation matrix; CI regenerates | route-security |
| API10 | Unsafe consumption of APIs | Partner/payment inputs are signed, replay-windowed, idempotent, rank-checked and amount-checked; adapters sit behind timeouts, retries, breakers | leads, money |

## ASVS (selected)
V2 authentication - met for staff/customers/publishers except password reset (open). V3 sessions - server-side revocable sessions, rotating refresh. V4 access control - met (see above). V5 validation/encoding - DTO whitelist, parameterised queries only (Prisma; the few raw queries use tagged templates), output sanitisation for CMS, CSV formula guard. V6 cryptography - AES-256-GCM, HKDF-derived keys, no custom primitives; **key rotation tooling missing**. V7 logging - structured, redacted, correlation ids; audit chain. V8 data protection - field encryption, masked responses, export controls; **retention purge jobs missing**. V9 communications - TLS expected at the edge; HSTS. V10 malicious code - dependency audit, secrets scan, image scan in CI. V12 files - magic-byte validation, scanner hook (stub), private storage, signed links. V13 API - covered above. V14 configuration - covered above.

## Dependency posture
`pnpm audit --prod`: no known vulnerabilities (after upgrading sanitize-html to 2.18 and overriding js-yaml >= 5.4.1). Jest transpiles the ESM-only HTML parser; at runtime Node >= 22.12 `require(esm)` loads it (the engines field says so).

## Findings that were fixed during this review
Undeclared runtime dependency (boot crash), body-parser errors surfacing as 500, slow-query logging initially blind to pool-level queries, route-prefix false positive in the structural test, sanitize-html advisories.

## Open items (ordered)
1. Real adapters + production readiness list clean. 2. Redis (or edge) rate limiting. 3. Staff password reset flow. 4. Encryption key rotation and retention purge jobs. 5. External penetration test and DPIA. 6. CAPTCHA/risk step-up for OTP abuse at scale. 7. Ship audit logs to an external append-only store. 8. Infrastructure-as-code and WAF rules.

## Adversarial audit (regression suite `test/e2e/security-audit.e2e-spec.ts`, 37 tests; `customer-otp.e2e-spec.ts`, 10; `test/unit/msg91.spec.ts`)
Each test asserts the secure behaviour and fails if the control is removed. Areas attacked: cross-customer and cross-publisher object access; role escalation (`roles:assign`, `roles:manage`, `assertCanGrant`, system-role immutability); non-staff tokens on `/admin/**`; step-up on **every** route marked `stepUp` (enumerated from decorator metadata, stale-MFA session); session revocation, refresh reuse and token forgery (alg none, wrong secret, MFA token as bearer); mass assignment; idempotency; rate limits on login, refresh, OTP and lead (including `X-Forwarded-For` spoofing); open redirects; markdown XSS; upload sniffing, size, double extension and traversal names (documents, media, imports); CSV formula injection and row/size caps; signed-URL tamper, traversal key and expiry; PII/token leakage into logs; audit rows for money/admin actions and the hash chain.

| ID | Severity | Finding | Status |
|---|---|---|---|
| SA-1 | Low | The "everything under `/admin` is staff-only" backstop in `PermissionsGuard` was case-sensitive, but Express routing is not: `GET /api/v1/ADMIN/me` skipped it for customer/publisher tokens (it answered 200 with the caller's own, empty, permission list). Every other admin route still demands a permission, so no data beyond the caller's own was reachable. | Fixed (`/i` match); test "non-staff tokens are refused on /admin/**" |
| SA-2 | Medium | A signed file link is a bearer credential for the file, but it was written to access logs twice (`req.url` and the Express wildcard `req.params.splat`). Anyone with log access could replay a link inside its 5-minute window. | Fixed: URL segment and `req.params` redacted in the pino serializer; test "log hygiene" |
| SA-3 | Low | Campaign landing-page paths accepted `//host` (protocol-relative). The click-time destination builder refuses cross-origin targets and a DB `CHECK` also rejects it, so no redirect could be issued, but the API answered 500 instead of 400 and relied on the last line of defence. | Fixed (validator rejects a leading `//`); test "landing paths, redirect targets and canonical paths" |
| SA-4 | Low | CMS `canonicalPath` accepted `//host`, letting an editor publish a canonical URL pointing at a foreign origin. | Fixed; same test |
| - | Info | Verified secure, no change: foreign ids answer 404 for applications, documents, info requests, tickets, privacy requests, saved products, links, QR codes, payouts and content; step-up is enforced on all 46 stepUp routes and is not renewed by refresh; refresh reuse kills the whole family; `Idempotency-Key` dedupes leads; payout amounts ignore client input; `/r/:code` never uses query input; markdown is escaped (raw HTML disabled) and sanitised; uploads are typed by content and stored under random keys; CSV exports prefix `= + - @`; tampered/expired/traversal file tokens are 404; audit chain verifies and detects tampering; unsafe production env is rejected (`env.spec`). | - |

### Open items from this audit
1. **Policy question (not changed):** `POST /admin/users/:id/reset-mfa` refuses any target holding a permission the actor lacks. As a result `security_admin` cannot reset a `sales_agent`, and `test/e2e/recovery.e2e-spec.ts` "MFA reset" fails on that step. Whether the rule should be "target's permissions must be a subset of the actor's, ignoring operational permissions" or "reset-mfa is allowed for any non-super-admin" is a product/security decision.
2. Account-existence oracles that were left as accepted risks: `POST /portal/register` answers 409 for a registered email, and `POST /auth/password-reset/request` does less work (so is faster) for unknown addresses. Both are rate limited; neither reveals staff status.
3. Password-reset links live encrypted in `notification_logs.vars_encrypted` until the send succeeds (cleared afterwards for SECURITY templates).
4. Rate limits are still per process unless `REDIS_URL` is set (unchanged).

## Customer OTP delivery (SMS)
`SmsPort.sendOtp()` is implemented by `Msg91Sms` (MSG91 Flow API, DLT template) selected with `SMS_PROVIDER=msg91`; the simulator is refused at boot in production and flagged by `GET /admin/system/status` (`productionReadiness`). Properties tested with a mocked HTTP layer: header-only credentials, no OTP/number/key/provider body in logs (masked number only), hard timeout, a retry only when the request provably never left (DNS/refused), generic 502 (provider rejected) / 503 (timeout, network) responses, undelivered code discarded and quota not burned, 5-minute expiry, 30 s cooldown, 5/hour/number, 5 attempts/challenge, identical error shapes. **Not verified against the live MSG91 service** (no credentials were available): confirm the request shape, template variable name and the success payload with a real key and an approved template before launch.
