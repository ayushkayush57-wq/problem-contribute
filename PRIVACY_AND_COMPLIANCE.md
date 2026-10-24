# Privacy and compliance

> **This is engineering documentation, not legal advice.** Nothing here has been reviewed by Indian counsel. Before launch, have qualified professionals confirm the current DPDP Act 2023 Rules and commencement dates, RBI directions for digital lending / lending service providers, IRDAI requirements for web aggregators and insurance intermediaries, TRAI/DLT rules for SMS, consumer-protection and ASCI influencer-disclosure rules, and payment regulations. No competitor or regulatory research was performed during this build.

## Operating model assumed
Lawful lead generation / referral. The platform does not lend, insure, broker or advise. Regulated activity is **switched off by default** and gated:
- `compliance.regulated_lending_referrals_enabled` - lead data may go to lending partners.
- `compliance.insurance_distribution_enabled` - insurance products can be published/shown and enquiries accepted.
Both are maker-checker settings (two people, fresh MFA, audited). Turning insurance off hides insurance products from the public catalog at once. Enable only with the authorisations on file.

## What the code does for you
| Requirement | Implementation |
|---|---|
| Purpose-specific, versioned consent | `consent_versions` (text hash, effective/retired), append-only `consent_records` (granted/withdrawn, channel, IP, UA). Purposes: `LEAD_SUBMISSION`, `PARTNER_SHARING`, `MARKETING_COMMS` (extensible). |
| Consent is for the text actually shown | Submissions carry the version number; a stale version is rejected (409). No active text => 503 (fail closed). A new text version voids consent recorded against the old one. |
| No sharing without permission | Routing checks, at queue time **and again at send time**: platform switch, partner approved, active contract, integration enabled, **partner-sharing consent**, geography, capacity. Which fields were shared is recorded per submission (`shared_fields`). Withdrawal between queueing and sending stops the transfer. |
| Data minimisation | Only the integration's configured field list is sent; email is not sent unless listed. |
| Access / correction / deletion requests | `privacy_requests` with a 30-day due date; ACCESS export (decrypted, audited, needs `sensitive:view` + step-up); DELETION anonymises customer + leads and kills sessions, **blocked while an application is in progress** (legal hold). |
| Marketing | Optional consent; SMS/email marketing refused without it; per-channel preferences; security messages cannot be disabled. |
| Auditability | Every PII reveal, export, download-URL issue and privacy action is in the hash-chained audit log. |
| Tracking | First-party visitor cookie only after the site sets `fin_cc=1`; never when `Sec-GPC: 1`; no personal data in any URL. |
| Product claims | Rates/premiums carry source + last-verified date; stale data (default 90 days) blocks publication; comparisons show missing values as unavailable, never zero, and never declare a "best" product; calculators and the premium endpoint say plainly they are estimates / unavailable. |
| Influencer disclosure | Content submissions without the disclosure flag are refused; content approval is separate from link authorisation. |

## Gaps you must close
1. **Legal text.** Consent and privacy-notice wording, terms for publishers, product disclaimers: supplied by counsel. The dev seed uses clearly-labelled placeholders.
2. **Retention enforcement.** Retention periods are documented in DATABASE.md; automated purge jobs for clicks, OTPs, old logs are not implemented.
3. **Breach response, vendor/processor register, DPIA, grievance officer, notice delivery** are organisational duties; there is no tooling for them here.
4. **Data localisation / cross-border transfer** depends on hosting choices (assumed India region) and each vendor; verify.
5. **Aadhaar/PAN/bank statements/health data:** the system deliberately does not collect them. If a partner flow needs them, design the legal basis and handling first. Payout PAN is stored as last-4 only.
6. **Insurance and lending specifics** (comparison/ranking rules for aggregators, mandatory disclosures, key-fact statements, DLA/LSP naming) are not modelled beyond the disclaimer/source fields.
7. SMS to Indian numbers needs DLT registration of sender and templates with the chosen provider.
