# Security

Baselines: OWASP ASVS (L2 target) and OWASP API Security Top 10 (2023). Every control below names the test that proves it; `pnpm test:e2e` runs them against a real PostgreSQL. Nothing here has had an independent penetration test.

## Authentication
- **Staff:** email + Argon2id (OWASP minimum cost) -> mandatory TOTP -> 10-minute HS256 JWT bound to a server-side session row checked on every request (logout, disable, password change and refresh-reuse revoke instantly). TOTP secrets are encrypted; codes cannot be replayed (monotonic step, atomic update). Lockout after 5 failures (15 min). Constant-work login for unknown users. *(auth.e2e-spec)*
- **Refresh tokens:** opaque, stored as SHA-256, rotated on every use; replaying a rotated token revokes the whole family; concurrent refreshes yield exactly one winner. Cookie is httpOnly, SameSite=Strict, path-scoped, Secure in production.
- **Step-up:** fresh MFA (5 min) required for user/role changes, settings, approvals, partner/integration/campaign/product publication, payouts, imports, rule and adjustment changes. A test enumerates these routes and fails if one loses the requirement. *(route-security.e2e-spec)*
- **Customers:** mobile OTP (6 digits, hashed, 5 min, 5 attempts, 30 s cooldown, 5/hour), identical responses for known/unknown numbers; delivery goes through the SMS port (`SMS_PROVIDER=msg91` in production; the simulator is refused at boot), a provider failure answers a generic 502/503 and discards the undelivered code. *(customer-otp.e2e-spec, msg91.spec)* **Publishers:** password; payout detail changes need the password again and reset verification.
- No password reset for staff yet (needs an email provider). No CAPTCHA (abuse controls are rate limits, cooldowns and caps).

## Authorisation
- Global guards, deny by default. 87 permission strings, 26 system roles, custom roles allowed; nobody can grant more than they hold; no self role changes.
- Row scope in services (agents see only their leads - a foreign id is a 404 not a 403; publishers only their own links, commissions, payouts, tickets; customers only their own data). *(leads, growth, money, comms specs)*
- `/admin/*` is staff-only regardless of annotation; portal and `/me` routes are bound to their principal type. The set of public routes is an exact allow-list in a test. *(route-security.e2e-spec)*
- Maker-checker: approvals framework (settings, commission rules, adjustments), partner approval, product publication, campaign approval, payout review -> approve -> execute with three distinct people (configurable), import upload != commit, content author != reviewer != publisher.

## Integrity of evidence and money
- Append-only tables enforced by DB triggers; audit log is hash-chained with a verify endpoint; a DB superuser can still alter it but the chain detects it (demonstrated by the backup drill's negative test). Ship audit logs off the database host for real tamper resistance.
- Ledger entries idempotent by unique key; duplicate webhooks, duplicate conversions, double approvals/payouts and cap/budget overruns are prevented by constraints and locks, each with a concurrent test. *(money, growth specs)*
- A payout is PAID only after a signed provider callback with matching amount; terminal provider states never flip; conflicts raise an audit alert.

## Data protection
- PII encrypted at field level (AES-256-GCM), blind indexes for lookup; masked in lists; full reveal is permission-gated, capped per day and audited; exports mask PII unless `sensitive:view`, are purpose-bound, expire after 24 h and are re-authorised at download.
- Never in logs/metrics/URLs: OTPs, passwords, tokens (pino redaction + label discipline + tests), bind parameters (slow-query log prints statement text only).
- Uploads: size cap, type by magic bytes not name, malware scan hook (quarantined if the scanner is unavailable), private storage, signed expiring download links with `nosniff` and `attachment`. SVG refused for media.
- Rendered CMS HTML is escaped and sanitised (sanitize-html >= 2.18); CSV output neutralises formula injection.

## Network / application
helmet (HSTS in production), CORS allow-list, 200 KB JSON limit, per-route throttles, `statement_timeout`, uniform error bodies without internals, open-redirect-proof tracking (destination only from stored, validated landing pages), SSRF surface avoided by design (no user-supplied URLs are fetched), webhook HMAC + timestamp window + event-id idempotency, secrets only via environment (validated at boot; production rejects placeholders, http origins, missing proxy hops).

## Supply chain
`pnpm audit --prod` clean at the time of writing; CI runs audit, gitleaks, Trivy on the image and fails on high/critical. Non-root runtime image without CLIs; migrations run from a separate `tools` image.

## Known gaps (tracked, not hidden)
1. Rate limits are per process (no Redis yet) - behind N instances the limit is N x. 
2. Simulators stand in for every third-party integration; production send paths fail closed until real adapters exist.
3. No staff password reset, no CAPTCHA, no key-rotation tooling, no retention purge jobs, no distributed tracing, no WAF/CDN configuration in the repo.
4. No external penetration test, no formal threat-model review beyond `docs/security/THREAT_MODEL.md`.
5. Audit hash chain is global and serialised: it is deliberately not written on high-volume public events (lead capture); privileged actions only.
