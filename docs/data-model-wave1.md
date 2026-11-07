# Data model, PRD wave 1

Migration: `prisma/migrations/20261107170843_prd_wave1` (strictly additive; one enum value added: `UserType.PARTNER`).
Conventions: uuid(7) ids, `publicId` on customer-facing records, snake_case `@@map`, `timestamptz`, money as BigInt paise (`*_minor`), rates as Int basis points (`*_bps`).

## PII rules
- Encrypted (AES-GCM envelope, same helper as `Lead.phoneEncrypted`): `eligibility_requests.inputs_encrypted`, `insurance_quote_requests.inputs_encrypted`, `loan_application_drafts.draft_encrypted`, `credit_reports.payload_encrypted`, `kyc_records.payload_encrypted`, `callback_requests.phone_encrypted`, `account_aggregator_consents.handle_encrypted`, `push_subscriptions.keys_encrypted`.
- Blind indexes (HMAC, lookup only): `callback_requests.phone_hash` (+ `phone_last4`), `account_aggregator_consents.handle_hash`. `push_subscriptions.endpoint_hash` and `loan_application_drafts.resume_token_hash`, `partner_api_keys.hash` are sha256 of secrets, never the secret.
- Non-PII derived bands for analytics: income_band, age_band, score_band, city_tier, cover_band. `kyc_records.masked_summary` and `mandate_requests.bank_masked` are display-safe only. `analytics_events.props` must hold no PII.

## Existing tables extended (all new columns nullable or defaulted)
- `loan_product_details`: rate_type, benchmark, spread_bps, apr_min/max_bps, min/max_age_at_maturity, min_work_experience_months, min_business_vintage_months, min_turnover_minor, min_credit_score, min_score_band, employer_categories[], instant, pre_approved_available, digital_process, expected_tat_hours, disbursal_hours, max_ltv_bps, prepayment_policy, foreclosure_charge_bps, part_payment_rules, moratorium_months, top_up_available, balance_transfer_eligible, segment_flags[], kfs_url, sample_agreement_url, category_details (json, validated in app).
- `insurance_product_details`: uin, claim_settlement_ratio_bps + csr_year + csr_source, incurred_claim_ratio_bps, solvency_ratio_bps, network_hospital/garage_count, room_rent_limit_text, ncb_bps, no_claim_bonus_bps, restoration_benefit, pre/post_hosp_days, day_care_count, ayush/opd/maternity_covered, lifelong_renewal, free_look_days, min_policy_term_years, premium_payment_terms int[], payout_options[], smoker_differentiated, trip_type, geography[], idv_min/max_minor, zero_dep_available, premium_from_minor + premium_source + premium_as_of, brochure_url, policy_wording_url, category_details.
- `partners`: logo_media_id, lender_kind (BANK|NBFC|FINTECH|HFC|INSURER|OTHER), rbi_licence_no, irdai_reg_no, description, website_url, cities[], grievance_officer_name/email/phone, customer_care_phone/email/url, rating_value/count/source/as_of.
- `users.type` enum gains `PARTNER` (TS `AuthUser['type']` updated; no exhaustive switches existed).

## New tables
| Area | Tables | Notes |
|---|---|---|
| Loan catalogue | loan_product_fees, loan_rate_slabs, product_eligibility_rules | slabs and rules versioned; rule trigger freezes non-DRAFT versions and forbids deleting them |
| Insurance | insurance_riders, insurer_stats | CSR dated and sourced, unique (partner, year, source) |
| Eligibility | eligibility_requests, eligibility_offers, loan_application_drafts | offers append-only (replay); rule_version_id links the rule used |
| Credit | credit_consents, credit_reports, credit_score_snapshots, credit_alerts | snapshots append-only; reports hold encrypted bureau payload + non-identifying factors |
| KYC/AA | kyc_records, account_aggregator_consents, bank_statement_analyses, esign_requests, mandate_requests | analyses store derived figures only |
| Quotes | insurance_quote_requests, insurance_quotes | quotes carry adapter_key and `simulated` flag |
| CX | callback_requests, channel_opt_ins, push_subscriptions, in_app_notifications, reviews, product_questions, product_answers, price_alerts, referrals | reviews: partial unique (customer, product) while not REJECTED, rating CHECK 1..5 |
| Partner portal | partner_users, partner_api_keys, partner_sla_policies, partner_invoices, partner_statements, rate_feed_runs | invoice/statement period CHECK `YYYY-MM` |
| Content | glossary_terms, content_translations, rate_snapshots | rate_snapshots append-only |
| Analytics | analytics_events, experiments, experiment_assignments | analytics PK (id, at) so it can be range-partitioned by `at` later |

## Integrity
- Append-only (UPDATE blocked, DELETE only under `SET LOCAL app.retention_purge='on'` via `forbid_mutation_unless_retention`): credit_score_snapshots, eligibility_offers, analytics_events, experiment_assignments. Fully immutable (`forbid_mutation`): rate_snapshots.
- Cascade from an eligibility request to its offers therefore needs the retention purge flag.
- CHECK constraints: range pairs (apr, age at maturity, slab dimensions, IDV, fee min/max), bps 0..10000, score 300..900, non-negative amounts, rating 1..5, callback window, referral not self, price alert target, opt-in subject.
- Permissions added (see `permissions.ts`): eligibility:rules_view/manage/approve, credit:view_reports, kyc:view, reviews:moderate, partners:portal_manage, feeds:manage, glossary:manage, experiments:manage, callbacks:work; granted to sensible system roles (super_admin gets all).
