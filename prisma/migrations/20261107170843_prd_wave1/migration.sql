-- CreateEnum
CREATE TYPE "LoanRateType" AS ENUM ('FIXED', 'FLOATING', 'REDUCING', 'FLAT');

-- CreateEnum
CREATE TYPE "PrepaymentPolicy" AS ENUM ('FREE', 'CHARGEABLE', 'LOCK_IN', 'NOT_ALLOWED');

-- CreateEnum
CREATE TYPE "LoanFeeKind" AS ENUM ('PROCESSING', 'PREPAYMENT', 'FORECLOSURE', 'PART_PAYMENT', 'LATE_PAYMENT', 'BOUNCE', 'CONVERSION', 'STAMP_DUTY', 'LEGAL', 'VALUATION', 'DOCUMENTATION', 'INSURANCE', 'CERSAI', 'OTHER');

-- CreateEnum
CREATE TYPE "RuleStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "SlabStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "LenderKind" AS ENUM ('BANK', 'NBFC', 'FINTECH', 'HFC', 'INSURER', 'OTHER');

-- CreateEnum
CREATE TYPE "EligibilityRequestStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "EligibilityVerdict" AS ENUM ('ELIGIBLE', 'MAYBE', 'NOT_ELIGIBLE');

-- CreateEnum
CREATE TYPE "DraftStage" AS ENUM ('OFFER_SELECTED', 'DETAILS', 'KYC', 'DOCUMENTS', 'REVIEW', 'SUBMITTED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "CreditBureau" AS ENUM ('CIBIL', 'EXPERIAN', 'EQUIFAX', 'CRIF');

-- CreateEnum
CREATE TYPE "CreditProviderMode" AS ENUM ('SIMULATOR', 'LIVE');

-- CreateEnum
CREATE TYPE "KycKind" AS ENUM ('PAN', 'AADHAAR_XML', 'DIGILOCKER', 'VIDEO_KYC', 'BANK_PENNYDROP');

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "AaConsentStatus" AS ENUM ('PENDING', 'ACTIVE', 'REJECTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "SignStatus" AS ENUM ('PENDING', 'SENT', 'SIGNED', 'DECLINED', 'EXPIRED', 'FAILED');

-- CreateEnum
CREATE TYPE "MandateKind" AS ENUM ('ENACH', 'UPI_AUTOPAY');

-- CreateEnum
CREATE TYPE "MandateStatus" AS ENUM ('PENDING', 'REGISTERED', 'ACTIVE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "QuoteRequestStatus" AS ENUM ('PENDING', 'QUOTED', 'PARTIAL', 'FAILED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "QuoteStatus" AS ENUM ('PENDING', 'QUOTED', 'DECLINED', 'REFERRED', 'ERROR', 'EXPIRED');

-- CreateEnum
CREATE TYPE "CallbackStatus" AS ENUM ('QUEUED', 'SCHEDULED', 'ATTEMPTED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OptInChannel" AS ENUM ('WHATSAPP', 'SMS', 'EMAIL', 'PUSH', 'VOICE');

-- CreateEnum
CREATE TYPE "ModerationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReferralStatus" AS ENUM ('INVITED', 'SIGNED_UP', 'QUALIFIED', 'REWARDED', 'REJECTED');

-- CreateEnum
CREATE TYPE "PartnerUserRole" AS ENUM ('OWNER', 'ADMIN', 'OPS', 'VIEWER');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PAID', 'DISPUTED', 'VOID');

-- CreateEnum
CREATE TYPE "ReconStatus" AS ENUM ('UPLOADED', 'MATCHING', 'MATCHED', 'MISMATCHED', 'RESOLVED');

-- CreateEnum
CREATE TYPE "FeedRunStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED');

-- CreateEnum
CREATE TYPE "TranslationStatus" AS ENUM ('DRAFT', 'REVIEW', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "ExperimentStatus" AS ENUM ('DRAFT', 'RUNNING', 'PAUSED', 'COMPLETED');

-- AlterEnum
ALTER TYPE "UserType" ADD VALUE 'PARTNER';

-- AlterTable
ALTER TABLE "insurance_product_details" ADD COLUMN     "ayush_covered" BOOLEAN,
ADD COLUMN     "brochure_url" TEXT,
ADD COLUMN     "category_details" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "claim_settlement_ratio_bps" INTEGER,
ADD COLUMN     "csr_source" TEXT,
ADD COLUMN     "csr_year" INTEGER,
ADD COLUMN     "day_care_count" INTEGER,
ADD COLUMN     "free_look_days" INTEGER,
ADD COLUMN     "geography" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "idv_max_minor" BIGINT,
ADD COLUMN     "idv_min_minor" BIGINT,
ADD COLUMN     "incurred_claim_ratio_bps" INTEGER,
ADD COLUMN     "lifelong_renewal" BOOLEAN,
ADD COLUMN     "maternity_covered" BOOLEAN,
ADD COLUMN     "min_policy_term_years" INTEGER,
ADD COLUMN     "ncb_bps" INTEGER,
ADD COLUMN     "network_garage_count" INTEGER,
ADD COLUMN     "network_hospital_count" INTEGER,
ADD COLUMN     "no_claim_bonus_bps" INTEGER,
ADD COLUMN     "opd_covered" BOOLEAN,
ADD COLUMN     "payout_options" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "policy_wording_url" TEXT,
ADD COLUMN     "post_hosp_days" INTEGER,
ADD COLUMN     "pre_hosp_days" INTEGER,
ADD COLUMN     "premium_as_of" TIMESTAMPTZ,
ADD COLUMN     "premium_from_minor" BIGINT,
ADD COLUMN     "premium_payment_terms" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "premium_source" TEXT,
ADD COLUMN     "restoration_benefit" BOOLEAN,
ADD COLUMN     "room_rent_limit_text" TEXT,
ADD COLUMN     "smoker_differentiated" BOOLEAN,
ADD COLUMN     "solvency_ratio_bps" INTEGER,
ADD COLUMN     "trip_type" TEXT,
ADD COLUMN     "uin" TEXT,
ADD COLUMN     "zero_dep_available" BOOLEAN;

-- AlterTable
ALTER TABLE "loan_product_details" ADD COLUMN     "apr_max_bps" INTEGER,
ADD COLUMN     "apr_min_bps" INTEGER,
ADD COLUMN     "balance_transfer_eligible" BOOLEAN,
ADD COLUMN     "benchmark" TEXT,
ADD COLUMN     "category_details" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "digital_process" BOOLEAN,
ADD COLUMN     "disbursal_hours" INTEGER,
ADD COLUMN     "employer_categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "expected_tat_hours" INTEGER,
ADD COLUMN     "foreclosure_charge_bps" INTEGER,
ADD COLUMN     "instant" BOOLEAN,
ADD COLUMN     "kfs_url" TEXT,
ADD COLUMN     "max_age_at_maturity" INTEGER,
ADD COLUMN     "max_ltv_bps" INTEGER,
ADD COLUMN     "min_age_at_maturity" INTEGER,
ADD COLUMN     "min_business_vintage_months" INTEGER,
ADD COLUMN     "min_credit_score" INTEGER,
ADD COLUMN     "min_score_band" TEXT,
ADD COLUMN     "min_turnover_minor" BIGINT,
ADD COLUMN     "min_work_experience_months" INTEGER,
ADD COLUMN     "moratorium_months" INTEGER,
ADD COLUMN     "part_payment_rules" TEXT,
ADD COLUMN     "pre_approved_available" BOOLEAN,
ADD COLUMN     "prepayment_policy" "PrepaymentPolicy",
ADD COLUMN     "rate_type" "LoanRateType",
ADD COLUMN     "sample_agreement_url" TEXT,
ADD COLUMN     "segment_flags" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "spread_bps" INTEGER,
ADD COLUMN     "top_up_available" BOOLEAN;

-- AlterTable
ALTER TABLE "partners" ADD COLUMN     "cities" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "customer_care_email" TEXT,
ADD COLUMN     "customer_care_phone" TEXT,
ADD COLUMN     "customer_care_url" TEXT,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "grievance_officer_email" TEXT,
ADD COLUMN     "grievance_officer_name" TEXT,
ADD COLUMN     "grievance_officer_phone" TEXT,
ADD COLUMN     "irdai_reg_no" TEXT,
ADD COLUMN     "lender_kind" "LenderKind",
ADD COLUMN     "logo_media_id" UUID,
ADD COLUMN     "rating_as_of" TIMESTAMPTZ,
ADD COLUMN     "rating_count" INTEGER,
ADD COLUMN     "rating_source" TEXT,
ADD COLUMN     "rating_value" DECIMAL(3,2),
ADD COLUMN     "rbi_licence_no" TEXT,
ADD COLUMN     "website_url" TEXT;

-- CreateTable
CREATE TABLE "loan_product_fees" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "kind" "LoanFeeKind" NOT NULL,
    "label" TEXT NOT NULL,
    "flat_minor" BIGINT,
    "percent_bps" INTEGER,
    "min_minor" BIGINT,
    "max_minor" BIGINT,
    "gst_applicable" BOOLEAN NOT NULL DEFAULT true,
    "applies_when" TEXT,
    "platform_fee" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "loan_product_fees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_rate_slabs" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" "SlabStatus" NOT NULL DEFAULT 'DRAFT',
    "effective_from" TIMESTAMPTZ NOT NULL,
    "effective_to" TIMESTAMPTZ,
    "min_score" INTEGER,
    "max_score" INTEGER,
    "min_income_minor" BIGINT,
    "employer_category" TEXT,
    "min_ltv_bps" INTEGER,
    "max_ltv_bps" INTEGER,
    "min_amount_minor" BIGINT,
    "max_amount_minor" BIGINT,
    "min_tenure_months" INTEGER,
    "max_tenure_months" INTEGER,
    "rate_bps" INTEGER NOT NULL,
    "fee_bps" INTEGER,
    "created_by" UUID,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "loan_rate_slabs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_eligibility_rules" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "RuleStatus" NOT NULL DEFAULT 'DRAFT',
    "effective_from" TIMESTAMPTZ,
    "rule" JSONB NOT NULL,
    "note" TEXT,
    "created_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "product_eligibility_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_riders" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "optional" BOOLEAN NOT NULL DEFAULT true,
    "premium_note" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insurance_riders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurer_stats" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "csr_individual_bps" INTEGER,
    "csr_group_bps" INTEGER,
    "icr_bps" INTEGER,
    "solvency_ratio_bps" INTEGER,
    "source" TEXT NOT NULL,
    "source_url" TEXT,
    "verified_at" TIMESTAMPTZ,
    "verified_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "insurer_stats_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eligibility_requests" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID,
    "lead_id" UUID,
    "vertical" "Vertical" NOT NULL,
    "category_id" UUID,
    "inputs_encrypted" TEXT NOT NULL,
    "income_band" TEXT,
    "age_band" TEXT,
    "score_band" TEXT,
    "city_tier" TEXT,
    "requested_amount_minor" BIGINT,
    "consent_record_id" UUID,
    "credit_consent_id" UUID,
    "status" "EligibilityRequestStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "eligibility_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "eligibility_offers" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "status" "EligibilityVerdict" NOT NULL,
    "reasons" JSONB NOT NULL DEFAULT '[]',
    "indicative_amount_minor" BIGINT,
    "indicative_rate_bps" INTEGER,
    "indicative_apr_bps" INTEGER,
    "indicative_emi_minor" BIGINT,
    "tenure_months" INTEGER,
    "match_score" INTEGER,
    "rank" INTEGER,
    "sponsored" BOOLEAN NOT NULL DEFAULT false,
    "rule_version_id" UUID,
    "computed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "eligibility_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_application_drafts" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "offer_id" UUID,
    "stage" "DraftStage" NOT NULL DEFAULT 'OFFER_SELECTED',
    "draft_encrypted" TEXT,
    "resume_token_hash" TEXT,
    "application_id" UUID,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "loan_application_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_consents" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "bureau" "CreditBureau" NOT NULL,
    "purpose" TEXT NOT NULL,
    "text_version" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_at" TIMESTAMPTZ,
    "ip" TEXT,
    "user_agent" TEXT,
    "artefact" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "credit_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_reports" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "bureau" "CreditBureau" NOT NULL,
    "mode" "CreditProviderMode" NOT NULL DEFAULT 'SIMULATOR',
    "score" INTEGER,
    "score_band" TEXT,
    "payload_encrypted" TEXT NOT NULL,
    "factors" JSONB NOT NULL DEFAULT '[]',
    "soft_pull" BOOLEAN NOT NULL DEFAULT true,
    "fetched_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "credit_reports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_score_snapshots" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "bureau" "CreditBureau" NOT NULL,
    "score" INTEGER NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_score_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_alerts" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kyc_records" (
    "id" UUID NOT NULL,
    "application_id" UUID,
    "customer_id" UUID NOT NULL,
    "kind" "KycKind" NOT NULL,
    "status" "KycStatus" NOT NULL DEFAULT 'PENDING',
    "provider_ref" TEXT,
    "masked_summary" JSONB NOT NULL DEFAULT '{}',
    "payload_encrypted" TEXT,
    "failure_reason" TEXT,
    "verified_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "kyc_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_aggregator_consents" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "application_id" UUID,
    "handle_encrypted" TEXT NOT NULL,
    "handle_hash" TEXT NOT NULL,
    "consent_id" TEXT,
    "status" "AaConsentStatus" NOT NULL DEFAULT 'PENDING',
    "purpose_code" TEXT NOT NULL,
    "fi_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fetch_from" TIMESTAMPTZ,
    "fetch_to" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "account_aggregator_consents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_analyses" (
    "id" UUID NOT NULL,
    "consent_id" UUID NOT NULL,
    "summary" JSONB NOT NULL,
    "fetched_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "esign_requests" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "status" "SignStatus" NOT NULL DEFAULT 'PENDING',
    "document_ref" TEXT,
    "provider_ref" TEXT,
    "signed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "esign_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mandate_requests" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "kind" "MandateKind" NOT NULL,
    "status" "MandateStatus" NOT NULL DEFAULT 'PENDING',
    "bank_masked" TEXT,
    "provider_ref" TEXT,
    "max_amount_minor" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "mandate_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_quote_requests" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "vertical" "Vertical" NOT NULL DEFAULT 'INSURANCE',
    "category_id" UUID,
    "customer_id" UUID,
    "inputs_encrypted" TEXT NOT NULL,
    "age_band" TEXT,
    "city_tier" TEXT,
    "cover_band" TEXT,
    "consent_record_id" UUID,
    "status" "QuoteRequestStatus" NOT NULL DEFAULT 'PENDING',
    "expires_at" TIMESTAMPTZ NOT NULL,
    "ip" TEXT,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "insurance_quote_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "insurance_quotes" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID,
    "insurer_partner_id" UUID NOT NULL,
    "status" "QuoteStatus" NOT NULL DEFAULT 'PENDING',
    "premium_minor" BIGINT,
    "sum_insured_minor" BIGINT,
    "term_years" INTEGER,
    "breakdown" JSONB NOT NULL DEFAULT '{}',
    "features" JSONB NOT NULL DEFAULT '{}',
    "response_ref" TEXT,
    "adapter_key" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT true,
    "quoted_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "insurance_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "callback_requests" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID,
    "lead_id" UUID,
    "phone_encrypted" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "phone_last4" TEXT NOT NULL,
    "preferred_language" TEXT,
    "window_start" TIMESTAMPTZ,
    "window_end" TIMESTAMPTZ,
    "topic" TEXT,
    "status" "CallbackStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "assigned_user_id" UUID,
    "consent_record_id" UUID,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "callback_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "channel_opt_ins" (
    "id" UUID NOT NULL,
    "user_id" UUID,
    "customer_id" UUID,
    "channel" "OptInChannel" NOT NULL,
    "purpose" TEXT NOT NULL,
    "opted_in_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opted_out_at" TIMESTAMPTZ,
    "source" TEXT NOT NULL,
    "proof" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "channel_opt_ins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "endpoint_hash" TEXT NOT NULL,
    "keys_encrypted" TEXT NOT NULL,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "in_app_notifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "read_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "in_app_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reviews" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "application_id" UUID,
    "policy_ref" TEXT,
    "product_id" UUID,
    "partner_id" UUID,
    "rating" INTEGER NOT NULL,
    "title" TEXT,
    "body" TEXT,
    "status" "ModerationStatus" NOT NULL DEFAULT 'PENDING',
    "verified_purchase" BOOLEAN NOT NULL DEFAULT false,
    "moderated_by" UUID,
    "moderated_at" TIMESTAMPTZ,
    "rejection_reason" TEXT,
    "partner_reply" TEXT,
    "partner_replied_by" UUID,
    "partner_replied_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "reviews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_questions" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "product_id" UUID NOT NULL,
    "asked_by" UUID,
    "body" TEXT NOT NULL,
    "status" "ModerationStatus" NOT NULL DEFAULT 'PENDING',
    "moderated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_answers" (
    "id" UUID NOT NULL,
    "question_id" UUID NOT NULL,
    "body" TEXT NOT NULL,
    "answered_by_type" TEXT NOT NULL,
    "answered_by" UUID,
    "partner_id" UUID,
    "status" "ModerationStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "price_alerts" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "product_id" UUID,
    "category_id" UUID,
    "threshold_bps" INTEGER NOT NULL,
    "channel" "OptInChannel" NOT NULL DEFAULT 'EMAIL',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_notified_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referrals" (
    "id" UUID NOT NULL,
    "referrer_customer_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "referred_customer_id" UUID,
    "status" "ReferralStatus" NOT NULL DEFAULT 'INVITED',
    "reward_minor" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "referrals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_users" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "role" "PartnerUserRole" NOT NULL DEFAULT 'VIEWER',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "disabled_at" TIMESTAMPTZ,

    CONSTRAINT "partner_users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_api_keys" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by" UUID,
    "expires_at" TIMESTAMPTZ,
    "last_used_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_sla_policies" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "first_response_hours" INTEGER,
    "decision_hours" INTEGER,
    "daily_lead_cap" INTEGER,
    "monthly_lead_cap" INTEGER,
    "caps" JSONB NOT NULL DEFAULT '{}',
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partner_sla_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_invoices" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "partner_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "amount_minor" BIGINT NOT NULL DEFAULT 0,
    "gst_minor" BIGINT NOT NULL DEFAULT 0,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "issued_at" TIMESTAMPTZ,
    "paid_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partner_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_statements" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "uploaded_file_ref" TEXT NOT NULL,
    "recon_status" "ReconStatus" NOT NULL DEFAULT 'UPLOADED',
    "summary" JSONB NOT NULL DEFAULT '{}',
    "uploaded_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partner_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_feed_runs" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "FeedRunStatus" NOT NULL DEFAULT 'PENDING',
    "rows_ok" INTEGER NOT NULL DEFAULT 0,
    "rows_failed" INTEGER NOT NULL DEFAULT 0,
    "file_ref" TEXT,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "rate_feed_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "glossary_terms" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "term" TEXT NOT NULL,
    "definition" TEXT NOT NULL,
    "status" "TranslationStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "glossary_terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_translations" (
    "id" UUID NOT NULL,
    "content_page_id" UUID NOT NULL,
    "locale" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "excerpt" TEXT,
    "body_markdown" TEXT NOT NULL,
    "status" "TranslationStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" UUID,
    "updated_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "content_translations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_snapshots" (
    "id" UUID NOT NULL,
    "product_id" UUID,
    "partner_id" UUID,
    "category_id" UUID,
    "rate_min_bps" INTEGER,
    "rate_max_bps" INTEGER,
    "captured_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "source" TEXT NOT NULL,

    CONSTRAINT "rate_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analytics_events" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "session_hash" TEXT,
    "customer_id" UUID,
    "props" JSONB NOT NULL DEFAULT '{}',
    "consent_state" TEXT NOT NULL DEFAULT 'ESSENTIAL',
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_events_pkey" PRIMARY KEY ("id","at")
);

-- CreateTable
CREATE TABLE "experiments" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT,
    "status" "ExperimentStatus" NOT NULL DEFAULT 'DRAFT',
    "variants" JSONB NOT NULL DEFAULT '[]',
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "experiments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "experiment_assignments" (
    "id" UUID NOT NULL,
    "experiment_key" TEXT NOT NULL,
    "subject_hash" TEXT NOT NULL,
    "variant" TEXT NOT NULL,
    "at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "experiment_assignments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "loan_product_fees_product_id_kind_idx" ON "loan_product_fees"("product_id", "kind");

-- CreateIndex
CREATE INDEX "loan_rate_slabs_product_id_status_effective_from_idx" ON "loan_rate_slabs"("product_id", "status", "effective_from");

-- CreateIndex
CREATE INDEX "product_eligibility_rules_product_id_status_idx" ON "product_eligibility_rules"("product_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_eligibility_rules_product_id_version_key" ON "product_eligibility_rules"("product_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_riders_product_id_key_key" ON "insurance_riders"("product_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "insurer_stats_partner_id_year_source_key" ON "insurer_stats"("partner_id", "year", "source");

-- CreateIndex
CREATE UNIQUE INDEX "eligibility_requests_public_id_key" ON "eligibility_requests"("public_id");

-- CreateIndex
CREATE INDEX "eligibility_requests_customer_id_created_at_idx" ON "eligibility_requests"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "eligibility_requests_lead_id_idx" ON "eligibility_requests"("lead_id");

-- CreateIndex
CREATE INDEX "eligibility_requests_status_created_at_idx" ON "eligibility_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "eligibility_requests_expires_at_idx" ON "eligibility_requests"("expires_at");

-- CreateIndex
CREATE INDEX "eligibility_offers_request_id_rank_idx" ON "eligibility_offers"("request_id", "rank");

-- CreateIndex
CREATE INDEX "eligibility_offers_product_id_computed_at_idx" ON "eligibility_offers"("product_id", "computed_at");

-- CreateIndex
CREATE UNIQUE INDEX "loan_application_drafts_public_id_key" ON "loan_application_drafts"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_application_drafts_resume_token_hash_key" ON "loan_application_drafts"("resume_token_hash");

-- CreateIndex
CREATE INDEX "loan_application_drafts_customer_id_stage_idx" ON "loan_application_drafts"("customer_id", "stage");

-- CreateIndex
CREATE INDEX "loan_application_drafts_expires_at_idx" ON "loan_application_drafts"("expires_at");

-- CreateIndex
CREATE INDEX "credit_consents_customer_id_bureau_granted_at_idx" ON "credit_consents"("customer_id", "bureau", "granted_at");

-- CreateIndex
CREATE UNIQUE INDEX "credit_reports_public_id_key" ON "credit_reports"("public_id");

-- CreateIndex
CREATE INDEX "credit_reports_customer_id_bureau_fetched_at_idx" ON "credit_reports"("customer_id", "bureau", "fetched_at");

-- CreateIndex
CREATE INDEX "credit_reports_expires_at_idx" ON "credit_reports"("expires_at");

-- CreateIndex
CREATE INDEX "credit_score_snapshots_customer_id_at_idx" ON "credit_score_snapshots"("customer_id", "at");

-- CreateIndex
CREATE INDEX "credit_alerts_customer_id_read_at_created_at_idx" ON "credit_alerts"("customer_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "kyc_records_customer_id_kind_status_idx" ON "kyc_records"("customer_id", "kind", "status");

-- CreateIndex
CREATE INDEX "kyc_records_application_id_idx" ON "kyc_records"("application_id");

-- CreateIndex
CREATE INDEX "kyc_records_status_created_at_idx" ON "kyc_records"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "account_aggregator_consents_consent_id_key" ON "account_aggregator_consents"("consent_id");

-- CreateIndex
CREATE INDEX "account_aggregator_consents_customer_id_status_idx" ON "account_aggregator_consents"("customer_id", "status");

-- CreateIndex
CREATE INDEX "account_aggregator_consents_handle_hash_idx" ON "account_aggregator_consents"("handle_hash");

-- CreateIndex
CREATE INDEX "bank_statement_analyses_consent_id_fetched_at_idx" ON "bank_statement_analyses"("consent_id", "fetched_at");

-- CreateIndex
CREATE INDEX "esign_requests_application_id_status_idx" ON "esign_requests"("application_id", "status");

-- CreateIndex
CREATE INDEX "mandate_requests_application_id_status_idx" ON "mandate_requests"("application_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "insurance_quote_requests_public_id_key" ON "insurance_quote_requests"("public_id");

-- CreateIndex
CREATE INDEX "insurance_quote_requests_customer_id_created_at_idx" ON "insurance_quote_requests"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "insurance_quote_requests_status_created_at_idx" ON "insurance_quote_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "insurance_quote_requests_expires_at_idx" ON "insurance_quote_requests"("expires_at");

-- CreateIndex
CREATE INDEX "insurance_quotes_request_id_status_idx" ON "insurance_quotes"("request_id", "status");

-- CreateIndex
CREATE INDEX "insurance_quotes_insurer_partner_id_idx" ON "insurance_quotes"("insurer_partner_id");

-- CreateIndex
CREATE INDEX "insurance_quotes_product_id_idx" ON "insurance_quotes"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "callback_requests_public_id_key" ON "callback_requests"("public_id");

-- CreateIndex
CREATE INDEX "callback_requests_status_window_start_idx" ON "callback_requests"("status", "window_start");

-- CreateIndex
CREATE INDEX "callback_requests_assigned_user_id_status_idx" ON "callback_requests"("assigned_user_id", "status");

-- CreateIndex
CREATE INDEX "callback_requests_phone_hash_created_at_idx" ON "callback_requests"("phone_hash", "created_at");

-- CreateIndex
CREATE INDEX "callback_requests_customer_id_idx" ON "callback_requests"("customer_id");

-- CreateIndex
CREATE INDEX "channel_opt_ins_customer_id_channel_purpose_idx" ON "channel_opt_ins"("customer_id", "channel", "purpose");

-- CreateIndex
CREATE INDEX "channel_opt_ins_user_id_channel_purpose_idx" ON "channel_opt_ins"("user_id", "channel", "purpose");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_hash_key" ON "push_subscriptions"("endpoint_hash");

-- CreateIndex
CREATE INDEX "push_subscriptions_customer_id_idx" ON "push_subscriptions"("customer_id");

-- CreateIndex
CREATE INDEX "in_app_notifications_user_id_read_at_created_at_idx" ON "in_app_notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "reviews_public_id_key" ON "reviews"("public_id");

-- CreateIndex
CREATE INDEX "reviews_product_id_status_created_at_idx" ON "reviews"("product_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "reviews_partner_id_status_created_at_idx" ON "reviews"("partner_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "reviews_status_created_at_idx" ON "reviews"("status", "created_at");

-- CreateIndex
CREATE INDEX "reviews_customer_id_idx" ON "reviews"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_questions_public_id_key" ON "product_questions"("public_id");

-- CreateIndex
CREATE INDEX "product_questions_product_id_status_created_at_idx" ON "product_questions"("product_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "product_questions_status_created_at_idx" ON "product_questions"("status", "created_at");

-- CreateIndex
CREATE INDEX "product_answers_question_id_status_idx" ON "product_answers"("question_id", "status");

-- CreateIndex
CREATE INDEX "price_alerts_customer_id_active_idx" ON "price_alerts"("customer_id", "active");

-- CreateIndex
CREATE INDEX "price_alerts_product_id_active_idx" ON "price_alerts"("product_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_code_key" ON "referrals"("code");

-- CreateIndex
CREATE UNIQUE INDEX "referrals_referred_customer_id_key" ON "referrals"("referred_customer_id");

-- CreateIndex
CREATE INDEX "referrals_referrer_customer_id_status_idx" ON "referrals"("referrer_customer_id", "status");

-- CreateIndex
CREATE INDEX "partner_users_partner_id_role_idx" ON "partner_users"("partner_id", "role");

-- CreateIndex
CREATE UNIQUE INDEX "partner_users_user_id_partner_id_key" ON "partner_users"("user_id", "partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "partner_api_keys_prefix_key" ON "partner_api_keys"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "partner_api_keys_hash_key" ON "partner_api_keys"("hash");

-- CreateIndex
CREATE INDEX "partner_api_keys_partner_id_revoked_at_idx" ON "partner_api_keys"("partner_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "partner_sla_policies_partner_id_key" ON "partner_sla_policies"("partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "partner_invoices_public_id_key" ON "partner_invoices"("public_id");

-- CreateIndex
CREATE INDEX "partner_invoices_status_period_idx" ON "partner_invoices"("status", "period");

-- CreateIndex
CREATE UNIQUE INDEX "partner_invoices_partner_id_period_key" ON "partner_invoices"("partner_id", "period");

-- CreateIndex
CREATE INDEX "partner_statements_partner_id_period_idx" ON "partner_statements"("partner_id", "period");

-- CreateIndex
CREATE INDEX "partner_statements_recon_status_idx" ON "partner_statements"("recon_status");

-- CreateIndex
CREATE INDEX "rate_feed_runs_partner_id_created_at_idx" ON "rate_feed_runs"("partner_id", "created_at");

-- CreateIndex
CREATE INDEX "rate_feed_runs_status_created_at_idx" ON "rate_feed_runs"("status", "created_at");

-- CreateIndex
CREATE INDEX "glossary_terms_status_locale_idx" ON "glossary_terms"("status", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "glossary_terms_slug_locale_key" ON "glossary_terms"("slug", "locale");

-- CreateIndex
CREATE INDEX "content_translations_locale_status_idx" ON "content_translations"("locale", "status");

-- CreateIndex
CREATE UNIQUE INDEX "content_translations_content_page_id_locale_key" ON "content_translations"("content_page_id", "locale");

-- CreateIndex
CREATE INDEX "rate_snapshots_product_id_captured_at_idx" ON "rate_snapshots"("product_id", "captured_at");

-- CreateIndex
CREATE INDEX "rate_snapshots_partner_id_captured_at_idx" ON "rate_snapshots"("partner_id", "captured_at");

-- CreateIndex
CREATE INDEX "rate_snapshots_category_id_captured_at_idx" ON "rate_snapshots"("category_id", "captured_at");

-- CreateIndex
CREATE INDEX "analytics_events_name_at_idx" ON "analytics_events"("name", "at");

-- CreateIndex
CREATE INDEX "analytics_events_customer_id_at_idx" ON "analytics_events"("customer_id", "at");

-- CreateIndex
CREATE INDEX "analytics_events_at_idx" ON "analytics_events"("at");

-- CreateIndex
CREATE UNIQUE INDEX "experiments_key_key" ON "experiments"("key");

-- CreateIndex
CREATE INDEX "experiment_assignments_experiment_key_variant_idx" ON "experiment_assignments"("experiment_key", "variant");

-- CreateIndex
CREATE UNIQUE INDEX "experiment_assignments_experiment_key_subject_hash_key" ON "experiment_assignments"("experiment_key", "subject_hash");

-- AddForeignKey
ALTER TABLE "loan_product_fees" ADD CONSTRAINT "loan_product_fees_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_rate_slabs" ADD CONSTRAINT "loan_rate_slabs_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_eligibility_rules" ADD CONSTRAINT "product_eligibility_rules_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_riders" ADD CONSTRAINT "insurance_riders_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurer_stats" ADD CONSTRAINT "insurer_stats_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_requests" ADD CONSTRAINT "eligibility_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_requests" ADD CONSTRAINT "eligibility_requests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_requests" ADD CONSTRAINT "eligibility_requests_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_offers" ADD CONSTRAINT "eligibility_offers_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "eligibility_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_offers" ADD CONSTRAINT "eligibility_offers_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "eligibility_offers" ADD CONSTRAINT "eligibility_offers_rule_version_id_fkey" FOREIGN KEY ("rule_version_id") REFERENCES "product_eligibility_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_application_drafts" ADD CONSTRAINT "loan_application_drafts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_application_drafts" ADD CONSTRAINT "loan_application_drafts_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_application_drafts" ADD CONSTRAINT "loan_application_drafts_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "eligibility_offers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_consents" ADD CONSTRAINT "credit_consents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_reports" ADD CONSTRAINT "credit_reports_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_reports" ADD CONSTRAINT "credit_reports_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "credit_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_score_snapshots" ADD CONSTRAINT "credit_score_snapshots_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_alerts" ADD CONSTRAINT "credit_alerts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_records" ADD CONSTRAINT "kyc_records_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kyc_records" ADD CONSTRAINT "kyc_records_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account_aggregator_consents" ADD CONSTRAINT "account_aggregator_consents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_analyses" ADD CONSTRAINT "bank_statement_analyses_consent_id_fkey" FOREIGN KEY ("consent_id") REFERENCES "account_aggregator_consents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "esign_requests" ADD CONSTRAINT "esign_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mandate_requests" ADD CONSTRAINT "mandate_requests_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_quote_requests" ADD CONSTRAINT "insurance_quote_requests_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_quote_requests" ADD CONSTRAINT "insurance_quote_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_quotes" ADD CONSTRAINT "insurance_quotes_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "insurance_quote_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_quotes" ADD CONSTRAINT "insurance_quotes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_quotes" ADD CONSTRAINT "insurance_quotes_insurer_partner_id_fkey" FOREIGN KEY ("insurer_partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "callback_requests" ADD CONSTRAINT "callback_requests_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "callback_requests" ADD CONSTRAINT "callback_requests_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "channel_opt_ins" ADD CONSTRAINT "channel_opt_ins_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "in_app_notifications" ADD CONSTRAINT "in_app_notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reviews" ADD CONSTRAINT "reviews_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_questions" ADD CONSTRAINT "product_questions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_questions" ADD CONSTRAINT "product_questions_asked_by_fkey" FOREIGN KEY ("asked_by") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_answers" ADD CONSTRAINT "product_answers_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "product_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_alerts" ADD CONSTRAINT "price_alerts_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referrer_customer_id_fkey" FOREIGN KEY ("referrer_customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_referred_customer_id_fkey" FOREIGN KEY ("referred_customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_users" ADD CONSTRAINT "partner_users_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_users" ADD CONSTRAINT "partner_users_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_api_keys" ADD CONSTRAINT "partner_api_keys_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_sla_policies" ADD CONSTRAINT "partner_sla_policies_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_invoices" ADD CONSTRAINT "partner_invoices_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_statements" ADD CONSTRAINT "partner_statements_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_feed_runs" ADD CONSTRAINT "rate_feed_runs_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_translations" ADD CONSTRAINT "content_translations_content_page_id_fkey" FOREIGN KEY ("content_page_id") REFERENCES "content_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_snapshots" ADD CONSTRAINT "rate_snapshots_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_snapshots" ADD CONSTRAINT "rate_snapshots_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "experiment_assignments" ADD CONSTRAINT "experiment_assignments_experiment_key_fkey" FOREIGN KEY ("experiment_key") REFERENCES "experiments"("key") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ============================================================================
-- Hand-written constraints and protections (not expressible in schema.prisma)
-- ============================================================================

-- Range / sanity CHECKs on new loan catalogue columns (same style as loan_amount_range etc.)
ALTER TABLE "loan_product_details"
  ADD CONSTRAINT loan_apr_range CHECK (apr_min_bps IS NULL OR apr_max_bps IS NULL OR apr_min_bps <= apr_max_bps),
  ADD CONSTRAINT loan_age_maturity_range CHECK (min_age_at_maturity IS NULL OR max_age_at_maturity IS NULL OR min_age_at_maturity <= max_age_at_maturity),
  ADD CONSTRAINT loan_ltv_bps CHECK (max_ltv_bps IS NULL OR max_ltv_bps BETWEEN 0 AND 10000),
  ADD CONSTRAINT loan_credit_score CHECK (min_credit_score IS NULL OR min_credit_score BETWEEN 300 AND 900),
  ADD CONSTRAINT loan_foreclosure_bps CHECK (foreclosure_charge_bps IS NULL OR foreclosure_charge_bps BETWEEN 0 AND 10000),
  ADD CONSTRAINT loan_new_nonneg CHECK (coalesce(min_turnover_minor,0) >= 0 AND coalesce(moratorium_months,0) >= 0
    AND coalesce(expected_tat_hours,0) >= 0 AND coalesce(disbursal_hours,0) >= 0);

ALTER TABLE "insurance_product_details"
  ADD CONSTRAINT ins_csr_bps CHECK (claim_settlement_ratio_bps IS NULL OR claim_settlement_ratio_bps BETWEEN 0 AND 10000),
  ADD CONSTRAINT ins_idv_range CHECK (idv_min_minor IS NULL OR idv_max_minor IS NULL OR idv_min_minor <= idv_max_minor),
  ADD CONSTRAINT ins_ncb_bps CHECK ((ncb_bps IS NULL OR ncb_bps BETWEEN 0 AND 10000) AND (no_claim_bonus_bps IS NULL OR no_claim_bonus_bps BETWEEN 0 AND 100000)),
  ADD CONSTRAINT ins_new_nonneg CHECK (coalesce(pre_hosp_days,0) >= 0 AND coalesce(post_hosp_days,0) >= 0
    AND coalesce(free_look_days,0) >= 0 AND coalesce(premium_from_minor,0) >= 0
    AND coalesce(network_hospital_count,0) >= 0 AND coalesce(network_garage_count,0) >= 0);

ALTER TABLE "partners"
  ADD CONSTRAINT partner_rating_range CHECK (rating_value IS NULL OR rating_value BETWEEN 0 AND 5);

ALTER TABLE "loan_product_fees"
  ADD CONSTRAINT loan_fee_values CHECK (coalesce(flat_minor,0) >= 0 AND coalesce(min_minor,0) >= 0 AND coalesce(max_minor,0) >= 0
    AND (percent_bps IS NULL OR percent_bps BETWEEN 0 AND 10000)
    AND (min_minor IS NULL OR max_minor IS NULL OR min_minor <= max_minor));

ALTER TABLE "loan_rate_slabs"
  ADD CONSTRAINT slab_effective_range CHECK (effective_to IS NULL OR effective_to > effective_from),
  ADD CONSTRAINT slab_score_range CHECK (min_score IS NULL OR max_score IS NULL OR min_score <= max_score),
  ADD CONSTRAINT slab_ltv_range CHECK (min_ltv_bps IS NULL OR max_ltv_bps IS NULL OR min_ltv_bps <= max_ltv_bps),
  ADD CONSTRAINT slab_amount_range CHECK (min_amount_minor IS NULL OR max_amount_minor IS NULL OR min_amount_minor <= max_amount_minor),
  ADD CONSTRAINT slab_tenure_range CHECK (min_tenure_months IS NULL OR max_tenure_months IS NULL OR min_tenure_months <= max_tenure_months),
  ADD CONSTRAINT slab_rate_bps CHECK (rate_bps >= 0 AND (fee_bps IS NULL OR fee_bps >= 0));

ALTER TABLE "product_eligibility_rules"
  ADD CONSTRAINT elig_rule_version CHECK (version >= 1);

ALTER TABLE "insurer_stats"
  ADD CONSTRAINT insurer_stats_bps CHECK (
    (csr_individual_bps IS NULL OR csr_individual_bps BETWEEN 0 AND 10000) AND
    (csr_group_bps IS NULL OR csr_group_bps BETWEEN 0 AND 10000) AND
    (icr_bps IS NULL OR icr_bps >= 0));

ALTER TABLE "eligibility_offers"
  ADD CONSTRAINT elig_offer_values CHECK (coalesce(indicative_amount_minor,0) >= 0 AND coalesce(indicative_emi_minor,0) >= 0
    AND coalesce(indicative_rate_bps,0) >= 0 AND coalesce(indicative_apr_bps,0) >= 0
    AND (match_score IS NULL OR match_score BETWEEN 0 AND 100));

ALTER TABLE "credit_reports"
  ADD CONSTRAINT credit_report_score CHECK (score IS NULL OR score BETWEEN 300 AND 900);
ALTER TABLE "credit_score_snapshots"
  ADD CONSTRAINT credit_snapshot_score CHECK (score BETWEEN 300 AND 900);

ALTER TABLE "account_aggregator_consents"
  ADD CONSTRAINT aa_fetch_range CHECK (fetch_from IS NULL OR fetch_to IS NULL OR fetch_from <= fetch_to);

ALTER TABLE "mandate_requests"
  ADD CONSTRAINT mandate_amount CHECK (max_amount_minor IS NULL OR max_amount_minor > 0);

ALTER TABLE "insurance_quotes"
  ADD CONSTRAINT quote_values CHECK (coalesce(premium_minor,0) >= 0 AND coalesce(sum_insured_minor,0) >= 0);

ALTER TABLE "callback_requests"
  ADD CONSTRAINT callback_window CHECK (window_start IS NULL OR window_end IS NULL OR window_start <= window_end),
  ADD CONSTRAINT callback_attempts CHECK (attempts >= 0);

ALTER TABLE "reviews"
  ADD CONSTRAINT review_rating CHECK (rating BETWEEN 1 AND 5);
-- One live review per customer per product (rejected ones may be resubmitted).
CREATE UNIQUE INDEX "reviews_customer_product_live_key" ON "reviews"("customer_id", "product_id")
  WHERE product_id IS NOT NULL AND status <> 'REJECTED';

ALTER TABLE "price_alerts"
  ADD CONSTRAINT price_alert_target CHECK (product_id IS NOT NULL OR category_id IS NOT NULL),
  ADD CONSTRAINT price_alert_threshold CHECK (threshold_bps > 0);

ALTER TABLE "referrals"
  ADD CONSTRAINT referral_not_self CHECK (referred_customer_id IS NULL OR referred_customer_id <> referrer_customer_id),
  ADD CONSTRAINT referral_reward CHECK (reward_minor IS NULL OR reward_minor >= 0);

ALTER TABLE "channel_opt_ins"
  ADD CONSTRAINT opt_in_subject CHECK (user_id IS NOT NULL OR customer_id IS NOT NULL);

ALTER TABLE "partner_sla_policies"
  ADD CONSTRAINT sla_nonneg CHECK (coalesce(first_response_hours,0) >= 0 AND coalesce(decision_hours,0) >= 0
    AND coalesce(daily_lead_cap,0) >= 0 AND coalesce(monthly_lead_cap,0) >= 0);

ALTER TABLE "partner_invoices"
  ADD CONSTRAINT invoice_amounts CHECK (amount_minor >= 0 AND gst_minor >= 0),
  ADD CONSTRAINT invoice_period CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

ALTER TABLE "partner_statements"
  ADD CONSTRAINT statement_period CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');

ALTER TABLE "rate_feed_runs"
  ADD CONSTRAINT feed_rows_nonneg CHECK (rows_ok >= 0 AND rows_failed >= 0);

ALTER TABLE "rate_snapshots"
  ADD CONSTRAINT rate_snapshot_range CHECK (rate_min_bps IS NULL OR rate_max_bps IS NULL OR rate_min_bps <= rate_max_bps),
  ADD CONSTRAINT rate_snapshot_target CHECK (product_id IS NOT NULL OR partner_id IS NOT NULL OR category_id IS NOT NULL);

-- Append-only evidence / history tables (same forbid_mutation() function as lead_events etc.).
-- eligibility_offers and rate_snapshots cascade/keep history: eligibility_offers rows are removed only via the
-- request's ON DELETE CASCADE by the retention purge, which opts in (SET LOCAL app.retention_purge = 'on').
CREATE TRIGGER credit_score_snapshots_append_only BEFORE UPDATE OR DELETE ON credit_score_snapshots
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
CREATE TRIGGER rate_snapshots_append_only BEFORE UPDATE OR DELETE ON rate_snapshots
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER eligibility_offers_append_only BEFORE UPDATE OR DELETE ON eligibility_offers
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
CREATE TRIGGER analytics_events_append_only BEFORE UPDATE OR DELETE ON analytics_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
CREATE TRIGGER experiment_assignments_append_only BEFORE UPDATE OR DELETE ON experiment_assignments
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();

-- Eligibility rule versions are kept for replay: once a version leaves DRAFT its rule/version/product are frozen
-- (only status may move ACTIVE -> RETIRED, plus approval metadata), and non-DRAFT versions can never be deleted.
CREATE OR REPLACE FUNCTION protect_eligibility_rule_versions() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'DRAFT' THEN
      RAISE EXCEPTION 'DELETE on % of a non-draft rule version is not allowed', TG_TABLE_NAME;
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.status <> 'DRAFT' AND (NEW.rule IS DISTINCT FROM OLD.rule OR NEW.version <> OLD.version
      OR NEW.product_id <> OLD.product_id) THEN
    RAISE EXCEPTION 'rule, version and product of a published rule version are immutable';
  END IF;
  IF OLD.status = 'RETIRED' AND NEW.status <> 'RETIRED' THEN
    RAISE EXCEPTION 'a retired rule version cannot be reactivated; create a new version';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER product_eligibility_rules_protect BEFORE UPDATE OR DELETE ON product_eligibility_rules
  FOR EACH ROW EXECUTE FUNCTION protect_eligibility_rule_versions();
