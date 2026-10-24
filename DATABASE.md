# Database

PostgreSQL 16+, Prisma 7. 82 tables, 14 migrations in `prisma/migrations` (the only way schema changes). CI applies them to an empty database and fails on drift against `schema.prisma` (`prisma migrate diff --exit-code`).

## Conventions
- UUIDv7 primary keys; separate opaque `public_id` for anything shown to outsiders (`lead_xxx`, `prt_xxx`, ...). Tracking links use random base-62 codes.
- Money: `BIGINT` paise. Rates: basis points. Never floats.
- `timestamptz` everywhere; sessions are forced to UTC (`-c timezone=UTC`) because the pg adapter drops offsets when parsing.
- Soft state via status columns; no unrestricted deletes of financial or audit data.
- Raw SQL inside migrations adds what Prisma cannot express: append-only triggers, CHECK constraints, partial unique indexes.

## Integrity enforced by the database itself
| Rule | Mechanism |
|---|---|
| Audit log, consent records, auth events, lead events, application events, lead contact log, click events, attribution records, commission ledger are immutable | `BEFORE UPDATE OR DELETE` trigger `forbid_mutation()` |
| One live job per (queue, dedupe key); one pending approval per entity; one open payout per publisher | partial unique indexes |
| Maker != checker (approvals), reviewer != approver (payouts) | CHECK constraints |
| A lead earns each conversion type once; an external ref is used once | `UNIQUE(lead_id, type)`, `UNIQUE(source, external_ref)` |
| One commission per conversion; ledger entries idempotent | `UNIQUE(conversion_id)`, `UNIQUE(idempotency_key)` |
| No zero ledger entries; no negative commissions/payouts | CHECK |
| Landing paths and redirects are internal only | CHECK on `campaign_landing_pages.path`, `redirects.*` |
| Loan/insurance numeric sanity (min <= max, 0..100 %) | CHECK |

## Domains and tables
- **Identity / control:** users, mfa_factors, roles, permissions, role_permissions, user_roles, user_sessions, authentication_events, audit_logs, approval_requests, system_settings, feature_flags, idempotency_keys
- **Consent / customers:** consent_versions, consent_records, customers, otp_challenges, privacy_requests, saved_products
- **Catalog / partners:** product_categories, products, loan_product_details, insurance_product_details, product_attributes, product_revisions, partners, partner_contracts, partner_integrations, partner_products
- **Sales:** teams, team_members, routing_rules, leads, lead_events, lead_notes, lead_followups, lead_contacts, lead_assignments, lead_workflow_transitions, partner_submissions, webhook_events, applications, application_events, application_documents, application_info_requests
- **Growth:** publishers, publisher_verifications, campaigns, campaign_products, campaign_landing_pages, campaign_creatives, campaign_participants, content_submissions, tracking_links, promo_codes, click_events, attribution_records, conversion_events
- **Money:** commission_rules, commissions, commission_ledger, payout_profiles, payout_requests, payout_batches, payout_batch_items, payout_transactions
- **Content / comms / support:** authors, content_pages, content_revisions, faqs, redirects, media_assets, notification_templates, notification_logs, notification_preferences, support_tickets, support_messages
- **Data / ops:** import_jobs, import_rows, export_jobs, background_job_records, analytics_daily

## Sensitive columns
Encrypted (AES-256-GCM, versioned prefix `v1.`): customer/lead phone & email, TOTP secrets, partner webhook secrets, payout beneficiary details, notification destinations and variables. Blind indexes (HMAC-SHA256 with a key derived by HKDF): phone/email hashes for dedupe and lookup.
Key rotation tooling does **not** exist yet (the `v1.` prefix leaves room for it).

## Retention (policy; purge jobs are NOT implemented except where noted)
| Data | Intended retention |
|---|---|
| Audit, consent, ledger, payouts | 8 years (confirm with finance/legal) |
| Click events | 13 months raw, then rollups only (`analytics_daily`) - purge job TODO |
| Notification logs | 12 months |
| OTP challenges, expired sessions | 30 days - purge job TODO |
| Exports | 24 h (cleanup job implemented) |
| Customer PII on request | anonymised by the DELETION workflow (implemented), blocked by legal hold while applications are live |

## Volume plan
`click_events` has a BRIN index on time and is the first table to partition by month once it exceeds ~100M rows; `lead_events`, `audit_logs`, `notification_logs` follow. Reports read `analytics_daily`, not the event tables.
