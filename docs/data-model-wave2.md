# Data model, PRD wave 2

Migration: `prisma/migrations/20261108071414_prd_wave2` (strictly additive). Conventions as wave 1: uuid(7) ids, `public_id` on customer-facing records, snake_case `@@map`, `timestamptz`, money as BigInt paise (`*_minor`), rates as bps. Hand-written SQL at the end of the migration adds CHECKs, partial unique indexes and append-only triggers.

Agents: **A** = gaps + complaints + helpful votes + partner replies; **B** = vault + OCR + co-applicant + employer; **C** = reminders + policy locker + advisor workbench + fraud; **D** = erasure + retention + ops; **E** = chatbot.

## Reused (nothing new added)
- Partner replies: `reviews.partner_reply/_by/_at` and `product_answers.answered_by_type='PARTNER'` already exist (A).
- Privacy requests: `privacy_requests` exists; only step tracking was missing (`erasure_runs`).
- Application documents: `application_documents` stays the per-application slot; vault shares link into it.
- Notifications/consent/opt-ins/callbacks/jobs/feature flags/settings reused as is (no new ops tables).

## Existing tables extended
- `reviews.helpful_count` int default 0 (denormalised; CHECK >= 0; maintained in the vote transaction) (A).
- Back-relations only on customers, leads, applications, application_documents, callback_requests, products, partners, privacy_requests.

## New tables
| Table | Agent | Notes |
|---|---|---|
| customer_vault_documents | B (A/D read) | customer-owned; `storage_ref_encrypted`, `filename_encrypted`; status PENDING_SCAN/ACTIVE/INFECTED/EXPIRED/DELETED; `deleted_at` soft delete, `erased_at` when blob erased; partial unique (customer, sha256) while not deleted |
| vault_document_shares | B | document -> application with required `consent_record_id`; `revoked_at`; partial unique live (document, application) |
| document_extractions | B | `fields_encrypted` JSON, `confidence_bps` 0..10000, `provider`, `simulated`, review_status; CHECK has a target document |
| co_applicants | B | name/phone/email/PAN encrypted; blind indexes `phone_hash` (+last4), `email_hash`, `pan_hash`; `invite_token_hash` (sha256); unique (application, phone_hash) |
| employer_verifications | B | method HR_EMAIL/PAYSLIP/EPFO/GST/BANK_CREDIT/MANUAL_CALL/API; status; `evidence_ref` opaque; HR contact encrypted + hash; `simulated` |
| complaints | A (D reads) | PII-light: category/status/product/partner/SLA timestamps in clear; `body_encrypted`, `contact_encrypted`+`contact_hash`; `sla_breached`, severity 1..3, csat 1..5 |
| complaint_events | A | append-only (trigger, retention purge may delete); optional encrypted note; `customer_visible` |
| complaint_stats_daily | A | PII-free rollup per (day, partner or platform, category) for the public transparency page; unique via COALESCE index; rebuilt by a job |
| review_helpful_votes | A | unique (review, customer); cascade from review |
| customer_policies | C | policy no. encrypted + `_hash` + `_last4`, unique (customer, hash); dates, premium paise, frequency, status, source MANUAL/PLATFORM; optional product/partner/application/vault doc link; soft delete |
| customer_loans | C | EMI/outstanding/principal paise, rate bps, `emi_day` 1..31, tenure end; account ref encrypted + hash + last4; source; soft delete |
| reminder_rules | C | per customer + kind (unique): `lead_days[]`, `channels[]` (OptInChannel), active |
| reminders | C | kind EMI_DUE/POLICY_RENEWAL/PREMIUM_DUE/DOC_EXPIRY; exactly one subject (policy, loan or vault doc) by CHECK; `notify_at`, status, attempts; **`dedupe_key` unique** for idempotent generation; index (status, notify_at) for the sender |
| advisor_call_notes | C | lead and/or callback, staff user, outcome enum, free text body (no OTP/PAN), next_action(+_at) |
| lead_next_actions | C | task queue index (assigned_user, status, due_at); optional link to the call note |
| lead_risk_signals | C | kind, score 0..100, `detail` JSON (counts/thresholds only, no raw PII), review_status |
| lead_fingerprints | C | HMAC blind indexes PHONE/EMAIL/DEVICE/IP/PAN per lead; index (kind, hash, created_at) for duplicate lookup; unique (lead, kind, hash) |
| duplicate_groups / duplicate_group_members | C | group keyed by (key_kind, key_hash) unique; status OPEN/CONFIRMED/DISMISSED; members PK (group, lead) |
| erasure_runs | D | privacy_request + customer, status incl. BLOCKED_LEGAL_HOLD, `dry_run`, `steps` JSON (`[{step,status,counts,at,error}]`, no PII) |
| chat_sessions | E | `anon_token_hash` (sha256) unique, `consent_record_id` required to persist transcript, `expires_at`, status |
| chat_messages | E | `content_encrypted`, `citations` JSON `[{kind,id,url}]`, model, `simulated`, tokens in/out, `guardrail_flags` JSON; append-only (retention purge may delete); cascade from session |
| chat_feedback | E | rating CHECK in (-1, 1), reason |
| knowledge_chunks | E | source_kind PRODUCT/GLOSSARY/CONTENT/FAQ/LENDER/POLICY + source_id + locale + text + `content_hash`; `embedding` `double precision[]` (no pgvector); unique (kind, source, hash, locale); `active` |
| chat_escalations | E | reason, optional `callback_id`/`lead_id`, status |

## PII rules
- Encrypted (AES-GCM envelope, `CryptoService`): `customer_vault_documents.storage_ref_encrypted/filename_encrypted`, `document_extractions.fields_encrypted`, `co_applicants.{full_name,phone,email,pan}_encrypted`, `employer_verifications.contact_encrypted`, `complaints.body_encrypted/contact_encrypted`, `complaint_events.note_encrypted`, `customer_policies.policy_number_encrypted`, `customer_loans.account_ref_encrypted`, `chat_messages.content_encrypted`.
- Blind indexes (HMAC, lookup only): co_applicants phone/email/pan, employer contact, complaints contact, policy number, loan account ref, lead_fingerprints.hash. Last4 columns are display-safe only.
- All new `*_encrypted` columns are in `scripts/rotate-keys.ts` `ENCRYPTED_COLUMNS` except `complaint_events.note_encrypted` and `chat_messages.content_encrypted`: those tables are append-only (UPDATE blocked), so in-place rotation is impossible; old key versions stay decryptable until retention purge.
- Never in clear: invite and anonymous chat tokens (sha256 only), risk-signal detail, erasure steps, analytics props.
- Free text in advisor notes and chat must be redacted by the service for OTP/PAN/Aadhaar patterns.

## Integrity
- Append-only (UPDATE blocked, DELETE only with `SET LOCAL app.retention_purge='on'`): complaint_events, chat_messages. Agent D's purge must set the flag.
- Partial unique indexes: live vault share per (document, application); live vault document per (customer, sha256); complaint_stats_daily per (day, COALESCE(partner), category).
- CHECKs: reminder exactly one subject, extraction confidence and target, complaint severity/csat/dates, policy dates and amounts, loan emi_day/amounts/rate bps, risk score, chat feedback rating, token counts, helpful_count.

## Permissions added (`permissions.ts`)
`complaints:manage`, `vault:view_meta`, `advisor:work`, `fraud:review`, `erasure:run` (wave 2 tasks A-D); `chatbot:manage` (knowledge, guardrails, transcript review) and `chatbot:view_transcripts` (E).
Grants: support_agent (complaints:manage, vault:view_meta, advisor:work), support_manager (+fraud:review, chatbot:manage, chatbot:view_transcripts), sales_manager (advisor:work, fraud:review), sales_agent (advisor:work), compliance_officer (complaints:manage, vault:view_meta, fraud:review, erasure:run, chatbot:view_transcripts); super_admin has all. `vault:view_meta` never exposes file contents.
