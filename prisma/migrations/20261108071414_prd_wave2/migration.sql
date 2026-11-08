-- CreateEnum
CREATE TYPE "VaultDocumentStatus" AS ENUM ('PENDING_SCAN', 'ACTIVE', 'INFECTED', 'EXPIRED', 'DELETED');

-- CreateEnum
CREATE TYPE "ExtractionStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ExtractionReviewStatus" AS ENUM ('UNREVIEWED', 'CONFIRMED', 'CORRECTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "CoApplicantStatus" AS ENUM ('INVITED', 'CONSENTED', 'KYC_PENDING', 'KYC_DONE', 'DECLINED', 'REMOVED');

-- CreateEnum
CREATE TYPE "EmployerVerificationMethod" AS ENUM ('HR_EMAIL', 'PAYSLIP', 'EPFO', 'GST', 'BANK_CREDIT', 'MANUAL_CALL', 'API');

-- CreateEnum
CREATE TYPE "EmployerVerificationStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'WAIVED');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'ACKNOWLEDGED', 'IN_PROGRESS', 'ESCALATED', 'RESOLVED', 'CLOSED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ComplaintChannel" AS ENUM ('WEB', 'EMAIL', 'PHONE', 'APP', 'PARTNER', 'REGULATOR');

-- CreateEnum
CREATE TYPE "PolicyType" AS ENUM ('HEALTH', 'TERM_LIFE', 'LIFE_SAVINGS', 'MOTOR_CAR', 'MOTOR_TWO_WHEELER', 'TRAVEL', 'HOME', 'PERSONAL_ACCIDENT', 'OTHER');

-- CreateEnum
CREATE TYPE "PremiumFrequency" AS ENUM ('SINGLE', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "CustomerPolicyStatus" AS ENUM ('ACTIVE', 'LAPSED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RecordSource" AS ENUM ('MANUAL', 'PLATFORM');

-- CreateEnum
CREATE TYPE "ReminderKind" AS ENUM ('EMI_DUE', 'POLICY_RENEWAL', 'PREMIUM_DUE', 'DOC_EXPIRY');

-- CreateEnum
CREATE TYPE "ReminderStatus" AS ENUM ('PENDING', 'SENT', 'FAILED', 'SKIPPED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "CallOutcome" AS ENUM ('CONNECTED_INTERESTED', 'CONNECTED_NOT_INTERESTED', 'CALL_BACK_LATER', 'NO_ANSWER', 'WRONG_NUMBER', 'DOCS_PENDING', 'CONVERTED', 'DO_NOT_CONTACT');

-- CreateEnum
CREATE TYPE "NextActionStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "RiskSignalKind" AS ENUM ('DUPLICATE_PHONE', 'DUPLICATE_EMAIL', 'DUPLICATE_DEVICE', 'IP_VELOCITY', 'PHONE_VELOCITY', 'DISPOSABLE_EMAIL', 'NAME_MISMATCH', 'BOT_SUSPECTED', 'OTHER');

-- CreateEnum
CREATE TYPE "FingerprintKind" AS ENUM ('PHONE', 'EMAIL', 'DEVICE', 'IP', 'PAN');

-- CreateEnum
CREATE TYPE "DuplicateGroupStatus" AS ENUM ('OPEN', 'CONFIRMED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "RiskReviewStatus" AS ENUM ('NEW', 'CONFIRMED_FRAUD', 'FALSE_POSITIVE');

-- CreateEnum
CREATE TYPE "ErasureRunStatus" AS ENUM ('PLANNED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'BLOCKED_LEGAL_HOLD');

-- CreateEnum
CREATE TYPE "ChatSessionStatus" AS ENUM ('ACTIVE', 'CLOSED', 'ESCALATED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "ChatRole" AS ENUM ('USER', 'ASSISTANT', 'SYSTEM', 'TOOL');

-- CreateEnum
CREATE TYPE "KnowledgeSourceKind" AS ENUM ('PRODUCT', 'GLOSSARY', 'CONTENT', 'FAQ', 'LENDER', 'POLICY');

-- CreateEnum
CREATE TYPE "ChatEscalationStatus" AS ENUM ('OPEN', 'HANDED_OFF', 'RESOLVED', 'CANCELLED');

-- AlterTable
ALTER TABLE "reviews" ADD COLUMN     "helpful_count" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "customer_vault_documents" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "storage_ref_encrypted" TEXT NOT NULL,
    "filename_encrypted" TEXT,
    "mime" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" "VaultDocumentStatus" NOT NULL DEFAULT 'PENDING_SCAN',
    "issued_at" TIMESTAMPTZ,
    "expires_at" TIMESTAMPTZ,
    "last_used_at" TIMESTAMPTZ,
    "deleted_at" TIMESTAMPTZ,
    "erased_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "customer_vault_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vault_document_shares" (
    "id" UUID NOT NULL,
    "document_id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "application_document_id" UUID,
    "consent_record_id" UUID NOT NULL,
    "shared_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ,

    CONSTRAINT "vault_document_shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_extractions" (
    "id" UUID NOT NULL,
    "vault_document_id" UUID,
    "application_document_id" UUID,
    "provider" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "status" "ExtractionStatus" NOT NULL DEFAULT 'PENDING',
    "fields_encrypted" TEXT,
    "confidence_bps" INTEGER,
    "review_status" "ExtractionReviewStatus" NOT NULL DEFAULT 'UNREVIEWED',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMPTZ,

    CONSTRAINT "document_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "co_applicants" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "application_id" UUID NOT NULL,
    "customer_id" UUID,
    "relation" TEXT NOT NULL,
    "full_name_encrypted" TEXT NOT NULL,
    "phone_encrypted" TEXT NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "phone_last4" TEXT NOT NULL,
    "email_encrypted" TEXT,
    "email_hash" TEXT,
    "pan_encrypted" TEXT,
    "pan_hash" TEXT,
    "income_band" TEXT,
    "status" "CoApplicantStatus" NOT NULL DEFAULT 'INVITED',
    "invite_token_hash" TEXT,
    "invite_expires_at" TIMESTAMPTZ,
    "consent_record_id" UUID,
    "kyc_record_id" UUID,
    "invited_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "co_applicants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employer_verifications" (
    "id" UUID NOT NULL,
    "application_id" UUID NOT NULL,
    "employer_name" TEXT NOT NULL,
    "employer_name_norm" TEXT NOT NULL,
    "method" "EmployerVerificationMethod" NOT NULL,
    "status" "EmployerVerificationStatus" NOT NULL DEFAULT 'PENDING',
    "evidence_ref" TEXT,
    "contact_encrypted" TEXT,
    "contact_hash" TEXT,
    "note" TEXT,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "requested_by" UUID,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "employer_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaints" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID,
    "lead_id" UUID,
    "application_id" UUID,
    "product_id" UUID,
    "partner_id" UUID,
    "category" TEXT NOT NULL,
    "channel" "ComplaintChannel" NOT NULL DEFAULT 'WEB',
    "subject" TEXT NOT NULL,
    "body_encrypted" TEXT NOT NULL,
    "contact_encrypted" TEXT,
    "contact_hash" TEXT,
    "status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "assigned_user_id" UUID,
    "severity" INTEGER NOT NULL DEFAULT 1,
    "opened_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acknowledged_at" TIMESTAMPTZ,
    "sla_due_at" TIMESTAMPTZ NOT NULL,
    "escalated_at" TIMESTAMPTZ,
    "resolved_at" TIMESTAMPTZ,
    "resolution" TEXT,
    "csat" INTEGER,
    "sla_breached" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "complaints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_events" (
    "id" UUID NOT NULL,
    "complaint_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "from_status" "ComplaintStatus",
    "to_status" "ComplaintStatus",
    "actor_type" TEXT NOT NULL,
    "actor_id" UUID,
    "customer_visible" BOOLEAN NOT NULL DEFAULT false,
    "note_encrypted" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_stats_daily" (
    "id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "partner_id" UUID,
    "category" TEXT NOT NULL,
    "opened" INTEGER NOT NULL DEFAULT 0,
    "resolved" INTEGER NOT NULL DEFAULT 0,
    "sla_breached" INTEGER NOT NULL DEFAULT 0,
    "resolution_minutes_sum" BIGINT NOT NULL DEFAULT 0,
    "csat_sum" INTEGER NOT NULL DEFAULT 0,
    "csat_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "complaint_stats_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "review_helpful_votes" (
    "id" UUID NOT NULL,
    "review_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "review_helpful_votes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_policies" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "insurer_name" TEXT NOT NULL,
    "partner_id" UUID,
    "product_id" UUID,
    "application_id" UUID,
    "type" "PolicyType" NOT NULL,
    "policy_number_encrypted" TEXT NOT NULL,
    "policy_number_hash" TEXT NOT NULL,
    "policy_number_last4" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "sum_assured_minor" BIGINT,
    "premium_minor" BIGINT,
    "premium_frequency" "PremiumFrequency",
    "next_premium_due" DATE,
    "status" "CustomerPolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "source" "RecordSource" NOT NULL DEFAULT 'MANUAL',
    "vault_document_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "customer_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_loans" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID NOT NULL,
    "lender_name" TEXT NOT NULL,
    "partner_id" UUID,
    "product_id" UUID,
    "loan_type" TEXT NOT NULL,
    "account_ref_encrypted" TEXT,
    "account_ref_hash" TEXT,
    "account_ref_last4" TEXT,
    "principal_minor" BIGINT,
    "outstanding_minor" BIGINT,
    "emi_minor" BIGINT NOT NULL,
    "interest_rate_bps" INTEGER,
    "emi_day" INTEGER NOT NULL,
    "tenure_end_date" DATE,
    "status" "CustomerPolicyStatus" NOT NULL DEFAULT 'ACTIVE',
    "source" "RecordSource" NOT NULL DEFAULT 'MANUAL',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "customer_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder_rules" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" "ReminderKind" NOT NULL,
    "lead_days" INTEGER[] DEFAULT ARRAY[3]::INTEGER[],
    "channels" "OptInChannel"[] DEFAULT ARRAY[]::"OptInChannel"[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "reminder_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminders" (
    "id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "kind" "ReminderKind" NOT NULL,
    "policy_id" UUID,
    "loan_id" UUID,
    "vault_document_id" UUID,
    "channel" "OptInChannel" NOT NULL,
    "due_at" TIMESTAMPTZ NOT NULL,
    "notify_at" TIMESTAMPTZ NOT NULL,
    "status" "ReminderStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "dedupe_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "advisor_call_notes" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "callback_id" UUID,
    "staff_user_id" UUID NOT NULL,
    "outcome" "CallOutcome" NOT NULL,
    "body" TEXT,
    "next_action" TEXT,
    "next_action_at" TIMESTAMPTZ,
    "duration_sec" INTEGER,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "advisor_call_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_next_actions" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "assigned_user_id" UUID NOT NULL,
    "call_note_id" UUID,
    "action" TEXT NOT NULL,
    "due_at" TIMESTAMPTZ NOT NULL,
    "status" "NextActionStatus" NOT NULL DEFAULT 'OPEN',
    "completed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_next_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_risk_signals" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "kind" "RiskSignalKind" NOT NULL,
    "score" INTEGER NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "review_status" "RiskReviewStatus" NOT NULL DEFAULT 'NEW',
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_risk_signals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "lead_fingerprints" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "kind" "FingerprintKind" NOT NULL,
    "hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "lead_fingerprints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "duplicate_groups" (
    "id" UUID NOT NULL,
    "key_kind" "FingerprintKind" NOT NULL,
    "key_hash" TEXT NOT NULL,
    "status" "DuplicateGroupStatus" NOT NULL DEFAULT 'OPEN',
    "lead_count" INTEGER NOT NULL DEFAULT 0,
    "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "note" TEXT,

    CONSTRAINT "duplicate_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "duplicate_group_members" (
    "group_id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "added_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "duplicate_group_members_pkey" PRIMARY KEY ("group_id","lead_id")
);

-- CreateTable
CREATE TABLE "erasure_runs" (
    "id" UUID NOT NULL,
    "privacy_request_id" UUID NOT NULL,
    "customer_id" UUID NOT NULL,
    "status" "ErasureRunStatus" NOT NULL DEFAULT 'PLANNED',
    "dry_run" BOOLEAN NOT NULL DEFAULT false,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "started_by" UUID,
    "started_at" TIMESTAMPTZ,
    "completed_at" TIMESTAMPTZ,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "erasure_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_sessions" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "customer_id" UUID,
    "anon_token_hash" TEXT,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "status" "ChatSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "consent_record_id" UUID,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "role" "ChatRole" NOT NULL,
    "content_encrypted" TEXT NOT NULL,
    "citations" JSONB NOT NULL DEFAULT '[]',
    "model" TEXT,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "tokens_in" INTEGER,
    "tokens_out" INTEGER,
    "guardrail_flags" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_feedback" (
    "id" UUID NOT NULL,
    "message_id" UUID NOT NULL,
    "rating" INTEGER NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "knowledge_chunks" (
    "id" UUID NOT NULL,
    "source_kind" "KnowledgeSourceKind" NOT NULL,
    "source_id" TEXT NOT NULL,
    "locale" TEXT NOT NULL DEFAULT 'en',
    "title" TEXT,
    "url" TEXT,
    "text" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[] DEFAULT ARRAY[]::DOUBLE PRECISION[],
    "embedding_model" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "knowledge_chunks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_escalations" (
    "id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "callback_id" UUID,
    "lead_id" UUID,
    "status" "ChatEscalationStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ,

    CONSTRAINT "chat_escalations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customer_vault_documents_public_id_key" ON "customer_vault_documents"("public_id");

-- CreateIndex
CREATE INDEX "customer_vault_documents_customer_id_status_kind_idx" ON "customer_vault_documents"("customer_id", "status", "kind");

-- CreateIndex
CREATE INDEX "customer_vault_documents_status_expires_at_idx" ON "customer_vault_documents"("status", "expires_at");

-- CreateIndex
CREATE INDEX "customer_vault_documents_sha256_idx" ON "customer_vault_documents"("sha256");

-- CreateIndex
CREATE INDEX "vault_document_shares_document_id_revoked_at_idx" ON "vault_document_shares"("document_id", "revoked_at");

-- CreateIndex
CREATE INDEX "vault_document_shares_application_id_revoked_at_idx" ON "vault_document_shares"("application_id", "revoked_at");

-- CreateIndex
CREATE INDEX "document_extractions_vault_document_id_created_at_idx" ON "document_extractions"("vault_document_id", "created_at");

-- CreateIndex
CREATE INDEX "document_extractions_application_document_id_created_at_idx" ON "document_extractions"("application_document_id", "created_at");

-- CreateIndex
CREATE INDEX "document_extractions_status_review_status_idx" ON "document_extractions"("status", "review_status");

-- CreateIndex
CREATE UNIQUE INDEX "co_applicants_public_id_key" ON "co_applicants"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "co_applicants_invite_token_hash_key" ON "co_applicants"("invite_token_hash");

-- CreateIndex
CREATE INDEX "co_applicants_application_id_status_idx" ON "co_applicants"("application_id", "status");

-- CreateIndex
CREATE INDEX "co_applicants_phone_hash_idx" ON "co_applicants"("phone_hash");

-- CreateIndex
CREATE INDEX "co_applicants_pan_hash_idx" ON "co_applicants"("pan_hash");

-- CreateIndex
CREATE UNIQUE INDEX "co_applicants_application_id_phone_hash_key" ON "co_applicants"("application_id", "phone_hash");

-- CreateIndex
CREATE INDEX "employer_verifications_application_id_status_idx" ON "employer_verifications"("application_id", "status");

-- CreateIndex
CREATE INDEX "employer_verifications_employer_name_norm_idx" ON "employer_verifications"("employer_name_norm");

-- CreateIndex
CREATE UNIQUE INDEX "complaints_public_id_key" ON "complaints"("public_id");

-- CreateIndex
CREATE INDEX "complaints_status_sla_due_at_idx" ON "complaints"("status", "sla_due_at");

-- CreateIndex
CREATE INDEX "complaints_customer_id_created_at_idx" ON "complaints"("customer_id", "created_at");

-- CreateIndex
CREATE INDEX "complaints_partner_id_category_opened_at_idx" ON "complaints"("partner_id", "category", "opened_at");

-- CreateIndex
CREATE INDEX "complaints_product_id_opened_at_idx" ON "complaints"("product_id", "opened_at");

-- CreateIndex
CREATE INDEX "complaints_assigned_user_id_status_idx" ON "complaints"("assigned_user_id", "status");

-- CreateIndex
CREATE INDEX "complaints_opened_at_idx" ON "complaints"("opened_at");

-- CreateIndex
CREATE INDEX "complaint_events_complaint_id_created_at_idx" ON "complaint_events"("complaint_id", "created_at");

-- CreateIndex
CREATE INDEX "complaint_stats_daily_day_idx" ON "complaint_stats_daily"("day");

-- CreateIndex
CREATE INDEX "complaint_stats_daily_partner_id_day_idx" ON "complaint_stats_daily"("partner_id", "day");

-- CreateIndex
CREATE INDEX "review_helpful_votes_customer_id_idx" ON "review_helpful_votes"("customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "review_helpful_votes_review_id_customer_id_key" ON "review_helpful_votes"("review_id", "customer_id");

-- CreateIndex
CREATE UNIQUE INDEX "customer_policies_public_id_key" ON "customer_policies"("public_id");

-- CreateIndex
CREATE INDEX "customer_policies_customer_id_status_end_date_idx" ON "customer_policies"("customer_id", "status", "end_date");

-- CreateIndex
CREATE INDEX "customer_policies_status_end_date_idx" ON "customer_policies"("status", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "customer_policies_customer_id_policy_number_hash_key" ON "customer_policies"("customer_id", "policy_number_hash");

-- CreateIndex
CREATE UNIQUE INDEX "customer_loans_public_id_key" ON "customer_loans"("public_id");

-- CreateIndex
CREATE INDEX "customer_loans_customer_id_status_idx" ON "customer_loans"("customer_id", "status");

-- CreateIndex
CREATE INDEX "customer_loans_status_emi_day_idx" ON "customer_loans"("status", "emi_day");

-- CreateIndex
CREATE UNIQUE INDEX "customer_loans_customer_id_account_ref_hash_key" ON "customer_loans"("customer_id", "account_ref_hash");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_rules_customer_id_kind_key" ON "reminder_rules"("customer_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "reminders_dedupe_key_key" ON "reminders"("dedupe_key");

-- CreateIndex
CREATE INDEX "reminders_status_notify_at_idx" ON "reminders"("status", "notify_at");

-- CreateIndex
CREATE INDEX "reminders_customer_id_status_due_at_idx" ON "reminders"("customer_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "reminders_policy_id_idx" ON "reminders"("policy_id");

-- CreateIndex
CREATE INDEX "reminders_loan_id_idx" ON "reminders"("loan_id");

-- CreateIndex
CREATE INDEX "advisor_call_notes_lead_id_created_at_idx" ON "advisor_call_notes"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "advisor_call_notes_staff_user_id_created_at_idx" ON "advisor_call_notes"("staff_user_id", "created_at");

-- CreateIndex
CREATE INDEX "advisor_call_notes_callback_id_idx" ON "advisor_call_notes"("callback_id");

-- CreateIndex
CREATE INDEX "lead_next_actions_assigned_user_id_status_due_at_idx" ON "lead_next_actions"("assigned_user_id", "status", "due_at");

-- CreateIndex
CREATE INDEX "lead_next_actions_lead_id_status_idx" ON "lead_next_actions"("lead_id", "status");

-- CreateIndex
CREATE INDEX "lead_risk_signals_lead_id_created_at_idx" ON "lead_risk_signals"("lead_id", "created_at");

-- CreateIndex
CREATE INDEX "lead_risk_signals_review_status_score_idx" ON "lead_risk_signals"("review_status", "score");

-- CreateIndex
CREATE INDEX "lead_risk_signals_kind_created_at_idx" ON "lead_risk_signals"("kind", "created_at");

-- CreateIndex
CREATE INDEX "lead_fingerprints_kind_hash_created_at_idx" ON "lead_fingerprints"("kind", "hash", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "lead_fingerprints_lead_id_kind_hash_key" ON "lead_fingerprints"("lead_id", "kind", "hash");

-- CreateIndex
CREATE INDEX "duplicate_groups_status_last_seen_at_idx" ON "duplicate_groups"("status", "last_seen_at");

-- CreateIndex
CREATE UNIQUE INDEX "duplicate_groups_key_kind_key_hash_key" ON "duplicate_groups"("key_kind", "key_hash");

-- CreateIndex
CREATE INDEX "duplicate_group_members_lead_id_idx" ON "duplicate_group_members"("lead_id");

-- CreateIndex
CREATE INDEX "erasure_runs_privacy_request_id_created_at_idx" ON "erasure_runs"("privacy_request_id", "created_at");

-- CreateIndex
CREATE INDEX "erasure_runs_status_created_at_idx" ON "erasure_runs"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "chat_sessions_public_id_key" ON "chat_sessions"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_sessions_anon_token_hash_key" ON "chat_sessions"("anon_token_hash");

-- CreateIndex
CREATE INDEX "chat_sessions_customer_id_last_at_idx" ON "chat_sessions"("customer_id", "last_at");

-- CreateIndex
CREATE INDEX "chat_sessions_status_expires_at_idx" ON "chat_sessions"("status", "expires_at");

-- CreateIndex
CREATE INDEX "chat_messages_session_id_created_at_idx" ON "chat_messages"("session_id", "created_at");

-- CreateIndex
CREATE INDEX "chat_feedback_message_id_idx" ON "chat_feedback"("message_id");

-- CreateIndex
CREATE INDEX "chat_feedback_rating_created_at_idx" ON "chat_feedback"("rating", "created_at");

-- CreateIndex
CREATE INDEX "knowledge_chunks_source_kind_source_id_idx" ON "knowledge_chunks"("source_kind", "source_id");

-- CreateIndex
CREATE INDEX "knowledge_chunks_active_locale_idx" ON "knowledge_chunks"("active", "locale");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_chunks_source_kind_source_id_content_hash_locale_key" ON "knowledge_chunks"("source_kind", "source_id", "content_hash", "locale");

-- CreateIndex
CREATE INDEX "chat_escalations_status_created_at_idx" ON "chat_escalations"("status", "created_at");

-- CreateIndex
CREATE INDEX "chat_escalations_session_id_idx" ON "chat_escalations"("session_id");

-- AddForeignKey
ALTER TABLE "customer_vault_documents" ADD CONSTRAINT "customer_vault_documents_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vault_document_shares" ADD CONSTRAINT "vault_document_shares_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "customer_vault_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vault_document_shares" ADD CONSTRAINT "vault_document_shares_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vault_document_shares" ADD CONSTRAINT "vault_document_shares_application_document_id_fkey" FOREIGN KEY ("application_document_id") REFERENCES "application_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_vault_document_id_fkey" FOREIGN KEY ("vault_document_id") REFERENCES "customer_vault_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_extractions" ADD CONSTRAINT "document_extractions_application_document_id_fkey" FOREIGN KEY ("application_document_id") REFERENCES "application_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_applicants" ADD CONSTRAINT "co_applicants_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employer_verifications" ADD CONSTRAINT "employer_verifications_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaints" ADD CONSTRAINT "complaints_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_events" ADD CONSTRAINT "complaint_events_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaints"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_review_id_fkey" FOREIGN KEY ("review_id") REFERENCES "reviews"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "review_helpful_votes" ADD CONSTRAINT "review_helpful_votes_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_policies" ADD CONSTRAINT "customer_policies_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_policies" ADD CONSTRAINT "customer_policies_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_policies" ADD CONSTRAINT "customer_policies_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_policies" ADD CONSTRAINT "customer_policies_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_loans" ADD CONSTRAINT "customer_loans_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_loans" ADD CONSTRAINT "customer_loans_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_loans" ADD CONSTRAINT "customer_loans_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_rules" ADD CONSTRAINT "reminder_rules_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_call_notes" ADD CONSTRAINT "advisor_call_notes_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "advisor_call_notes" ADD CONSTRAINT "advisor_call_notes_callback_id_fkey" FOREIGN KEY ("callback_id") REFERENCES "callback_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_next_actions" ADD CONSTRAINT "lead_next_actions_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_next_actions" ADD CONSTRAINT "lead_next_actions_call_note_id_fkey" FOREIGN KEY ("call_note_id") REFERENCES "advisor_call_notes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_risk_signals" ADD CONSTRAINT "lead_risk_signals_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_fingerprints" ADD CONSTRAINT "lead_fingerprints_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "duplicate_group_members" ADD CONSTRAINT "duplicate_group_members_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "duplicate_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "duplicate_group_members" ADD CONSTRAINT "duplicate_group_members_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "erasure_runs" ADD CONSTRAINT "erasure_runs_privacy_request_id_fkey" FOREIGN KEY ("privacy_request_id") REFERENCES "privacy_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "erasure_runs" ADD CONSTRAINT "erasure_runs_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_sessions" ADD CONSTRAINT "chat_sessions_customer_id_fkey" FOREIGN KEY ("customer_id") REFERENCES "customers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_feedback" ADD CONSTRAINT "chat_feedback_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "chat_messages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_escalations" ADD CONSTRAINT "chat_escalations_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "chat_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_escalations" ADD CONSTRAINT "chat_escalations_callback_id_fkey" FOREIGN KEY ("callback_id") REFERENCES "callback_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_escalations" ADD CONSTRAINT "chat_escalations_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────────── Integrity (hand-written, wave 2) ─────────────
-- At most one live (non-revoked) share per document and application.
CREATE UNIQUE INDEX "vault_document_shares_live_uq" ON "vault_document_shares" ("document_id", "application_id") WHERE "revoked_at" IS NULL;
-- A customer cannot hold the same live file twice.
CREATE UNIQUE INDEX "customer_vault_documents_live_sha_uq" ON "customer_vault_documents" ("customer_id", "sha256") WHERE "deleted_at" IS NULL;
-- Platform-wide (NULL partner) and per-partner complaint rollup rows are each unique per day+category.
CREATE UNIQUE INDEX "complaint_stats_daily_uq" ON "complaint_stats_daily" ("day", COALESCE("partner_id", '00000000-0000-0000-0000-000000000000'::uuid), "category");
-- Expiry reminders are generated for exactly one subject.
ALTER TABLE "reminders"
  ADD CONSTRAINT reminder_subject CHECK (
    (CASE WHEN "policy_id" IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN "loan_id" IS NOT NULL THEN 1 ELSE 0 END + CASE WHEN "vault_document_id" IS NOT NULL THEN 1 ELSE 0 END) = 1),
  ADD CONSTRAINT reminder_attempts_nonneg CHECK (attempts >= 0);

ALTER TABLE "customer_vault_documents"
  ADD CONSTRAINT vault_size_nonneg CHECK (size_bytes >= 0);
ALTER TABLE "document_extractions"
  ADD CONSTRAINT extraction_conf_bps CHECK (confidence_bps IS NULL OR (confidence_bps BETWEEN 0 AND 10000)),
  ADD CONSTRAINT extraction_target CHECK (vault_document_id IS NOT NULL OR application_document_id IS NOT NULL);
ALTER TABLE "complaints"
  ADD CONSTRAINT complaint_severity CHECK (severity BETWEEN 1 AND 3),
  ADD CONSTRAINT complaint_csat CHECK (csat IS NULL OR (csat BETWEEN 1 AND 5)),
  ADD CONSTRAINT complaint_sla_after_open CHECK (sla_due_at >= opened_at),
  ADD CONSTRAINT complaint_resolved_after_open CHECK (resolved_at IS NULL OR resolved_at >= opened_at);
ALTER TABLE "customer_policies"
  ADD CONSTRAINT policy_dates CHECK (end_date >= start_date),
  ADD CONSTRAINT policy_amounts_nonneg CHECK ((sum_assured_minor IS NULL OR sum_assured_minor >= 0) AND (premium_minor IS NULL OR premium_minor >= 0));
ALTER TABLE "customer_loans"
  ADD CONSTRAINT loan_emi_day CHECK (emi_day BETWEEN 1 AND 31),
  ADD CONSTRAINT loan_amounts_nonneg CHECK (emi_minor >= 0 AND (principal_minor IS NULL OR principal_minor >= 0) AND (outstanding_minor IS NULL OR outstanding_minor >= 0)),
  ADD CONSTRAINT loan_rate_bps CHECK (interest_rate_bps IS NULL OR (interest_rate_bps BETWEEN 0 AND 10000));
ALTER TABLE "lead_risk_signals"
  ADD CONSTRAINT risk_score_range CHECK (score BETWEEN 0 AND 100);
ALTER TABLE "chat_feedback"
  ADD CONSTRAINT chat_feedback_rating CHECK (rating IN (-1, 1));
ALTER TABLE "chat_messages"
  ADD CONSTRAINT chat_tokens_nonneg CHECK ((tokens_in IS NULL OR tokens_in >= 0) AND (tokens_out IS NULL OR tokens_out >= 0));
ALTER TABLE "reviews"
  ADD CONSTRAINT review_helpful_nonneg CHECK (helpful_count >= 0);

-- Append-only: complaint_events and chat_messages (retention purge may delete, never update).
CREATE TRIGGER complaint_events_append_only BEFORE UPDATE OR DELETE ON complaint_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
CREATE TRIGGER chat_messages_append_only BEFORE UPDATE OR DELETE ON chat_messages
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation_unless_retention();
