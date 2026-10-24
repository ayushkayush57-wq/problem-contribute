# Threat model (STRIDE-lite; Phase 0 draft, reviewed in Phase 10)

Controls are implemented and tested; see `SECURITY.md` and `docs/security/SECURITY_REVIEW.md` for evidence and open items.

Assets: customer PII and consent, payout bank details, commission ledger, partner credentials, admin sessions, audit trail.
Actors: anonymous bots, malicious affiliates/influencers, compromised staff, malicious partners, insider fraud.

| # | Threat | Control |
|---|---|---|
| 1 | IDOR: affiliate reads another's leads/commissions | Principal-scoped queries in every service (a foreign id answers 404); tests per portal role |
| 2 | Click/lead fraud by affiliates (bots, self-referral) | Rate limit, bot heuristics, `suspected` class, pay only on partner-confirmed conversion, self-referral check, hold period |
| 3 | Duplicate conversion / double payout | DB unique constraints, idempotency keys, row locks on payout approval, concurrency tests |
| 4 | Insider approves own payout | Maker-checker CHECK + service rule, step-up MFA, audit |
| 5 | Open redirect via tracking link | Destination allow-list per campaign; destination stored not taken from query |
| 6 | Credential theft/brute force | Argon2id, lockout, throttle, MFA, refresh rotation with reuse detection |
| 7 | OTP abuse / SMS pumping | Per-number+IP+device limits, CAPTCHA risk step, daily budgets |
| 8 | PII leakage via logs/exports | Redaction, export purpose + permission + audit, expiring signed URLs |
| 9 | PII sent to unauthorised partner | Routing engine checks contract, consent scope, partner approval before any send; deny by default |
| 10 | Webhook forgery/replay | HMAC + timestamp window + event id dedupe |
| 11 | SSRF via integration URLs | Egress allow-list, block private ranges, resolve-then-connect |
| 12 | Malicious uploads | Type/size allow-list, content sniffing, AV scan queue, private bucket, signed URLs |
| 13 | Secret exposure | Secrets manager, no secrets in repo/images, gitleaks in CI |
| 14 | Audit tampering | Insert-only DB role, hash chain, off-box shipping |
| 15 | Cache poisoning/cross-user leak | Only public data cached, keys exclude identity; no auth responses cached |
| 16 | Mass assignment / forged status | DTO allow-lists (`whitelist`, `forbidNonWhitelisted`), server-derived fields |
| 17 | Regulatory misrepresentation | Compliance flags gate regulated features; mandatory disclosures; source + verified date on rates |

Baselines: OWASP ASVS L2, API Top 10 2023. Review again at end of each phase.
