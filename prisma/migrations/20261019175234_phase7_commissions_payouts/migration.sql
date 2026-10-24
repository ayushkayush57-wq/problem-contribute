-- CreateEnum
CREATE TYPE "CommissionModel" AS ENUM ('FIXED', 'PERCENT', 'HYBRID', 'TIERED');

-- CreateEnum
CREATE TYPE "CommissionStatus" AS ENUM ('PENDING', 'UNDER_VALIDATION', 'CONFIRMED', 'REJECTED', 'REVERSED', 'PAYABLE', 'APPROVED_FOR_PAYOUT', 'PROCESSING', 'PAID');

-- CreateEnum
CREATE TYPE "LedgerBucket" AS ENUM ('PENDING', 'PAYABLE');

-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('REQUESTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'PROCESSING', 'PAID', 'FAILED', 'CANCELLED');

-- AlterTable
ALTER TABLE "conversion_events" ADD COLUMN     "amount_minor" BIGINT;

-- CreateTable
CREATE TABLE "commission_rules" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "ConversionType" NOT NULL,
    "model" "CommissionModel" NOT NULL,
    "category_id" UUID,
    "product_id" UUID,
    "campaign_id" UUID,
    "publisher_id" UUID,
    "fixed_minor" BIGINT,
    "percent_bps" INTEGER,
    "tiers" JSONB NOT NULL DEFAULT '[]',
    "max_per_conversion_minor" BIGINT,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "priority" INTEGER NOT NULL DEFAULT 100,
    "effective_from" TIMESTAMPTZ NOT NULL,
    "effective_to" TIMESTAMPTZ,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commissions" (
    "id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "conversion_id" UUID NOT NULL,
    "rule_id" UUID,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "CommissionStatus" NOT NULL DEFAULT 'PENDING',
    "calc" JSONB NOT NULL,
    "status_reason" TEXT,
    "hold_until" TIMESTAMPTZ,
    "confirmed_at" TIMESTAMPTZ,
    "payable_at" TIMESTAMPTZ,
    "payout_id" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "commissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "commission_ledger" (
    "id" BIGSERIAL NOT NULL,
    "publisher_id" UUID NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "bucket" "LedgerBucket" NOT NULL,
    "entryType" TEXT NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "commission_id" UUID,
    "payout_id" UUID,
    "reverses_entry_id" BIGINT,
    "group_id" UUID NOT NULL,
    "reason" TEXT,
    "created_by" UUID,
    "idempotency_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "commission_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_profiles" (
    "id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "beneficiary_name" TEXT NOT NULL,
    "details_encrypted" TEXT NOT NULL,
    "last4" TEXT NOT NULL,
    "verification" TEXT NOT NULL DEFAULT 'UNVERIFIED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "verified_by" UUID,
    "verified_at" TIMESTAMPTZ,
    "tax_metadata" JSONB NOT NULL DEFAULT '{}',
    "updated_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_requests" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "publisher_id" UUID NOT NULL,
    "amount_minor" BIGINT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "status" "PayoutStatus" NOT NULL DEFAULT 'REQUESTED',
    "profile_version" INTEGER NOT NULL,
    "invoice_ref" TEXT,
    "tax_metadata" JSONB NOT NULL DEFAULT '{}',
    "reviewed_by" UUID,
    "approved_by" UUID,
    "executed_by" UUID,
    "decision_note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payout_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_batches" (
    "id" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payout_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payout_batch_items" (
    "batch_id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,

    CONSTRAINT "payout_batch_items_pkey" PRIMARY KEY ("batch_id","payout_id")
);

-- CreateTable
CREATE TABLE "payout_transactions" (
    "id" UUID NOT NULL,
    "payout_id" UUID NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT,
    "status" TEXT NOT NULL DEFAULT 'INITIATED',
    "amount_minor" BIGINT NOT NULL,
    "failure_reason" TEXT,
    "utr" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settled_at" TIMESTAMPTZ,

    CONSTRAINT "payout_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "commission_rules_trigger_active_effective_from_idx" ON "commission_rules"("trigger", "active", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "commissions_conversion_id_key" ON "commissions"("conversion_id");

-- CreateIndex
CREATE INDEX "commissions_publisher_id_status_idx" ON "commissions"("publisher_id", "status");

-- CreateIndex
CREATE INDEX "commissions_status_hold_until_idx" ON "commissions"("status", "hold_until");

-- CreateIndex
CREATE INDEX "commissions_campaign_id_idx" ON "commissions"("campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "commission_ledger_idempotency_key_key" ON "commission_ledger"("idempotency_key");

-- CreateIndex
CREATE INDEX "commission_ledger_publisher_id_bucket_idx" ON "commission_ledger"("publisher_id", "bucket");

-- CreateIndex
CREATE INDEX "commission_ledger_commission_id_idx" ON "commission_ledger"("commission_id");

-- CreateIndex
CREATE INDEX "commission_ledger_payout_id_idx" ON "commission_ledger"("payout_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_profiles_publisher_id_key" ON "payout_profiles"("publisher_id");

-- CreateIndex
CREATE UNIQUE INDEX "payout_requests_public_id_key" ON "payout_requests"("public_id");

-- CreateIndex
CREATE INDEX "payout_requests_publisher_id_status_idx" ON "payout_requests"("publisher_id", "status");

-- CreateIndex
CREATE INDEX "payout_requests_status_created_at_idx" ON "payout_requests"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payout_transactions_idempotency_key_key" ON "payout_transactions"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "payout_transactions_provider_ref_key" ON "payout_transactions"("provider_ref");

-- CreateIndex
CREATE INDEX "payout_transactions_payout_id_idx" ON "payout_transactions"("payout_id");

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "commission_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payout_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "payout_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_batch_items" ADD CONSTRAINT "payout_batch_items_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payout_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payout_transactions" ADD CONSTRAINT "payout_transactions_payout_id_fkey" FOREIGN KEY ("payout_id") REFERENCES "payout_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Money journal is immutable.
CREATE TRIGGER commission_ledger_append_only BEFORE UPDATE OR DELETE ON commission_ledger
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
ALTER TABLE commission_ledger ADD CONSTRAINT ledger_nonzero CHECK (amount_minor <> 0);
ALTER TABLE commissions ADD CONSTRAINT commission_nonneg CHECK (amount_minor >= 0);
ALTER TABLE payout_requests
  ADD CONSTRAINT payout_positive CHECK (amount_minor > 0),
  ADD CONSTRAINT payout_review_not_approve CHECK (reviewed_by IS NULL OR approved_by IS NULL OR reviewed_by <> approved_by);
-- A commission can sit in at most one payout, and a payout request only once per publisher at a time.
CREATE UNIQUE INDEX one_open_payout_per_publisher ON payout_requests (publisher_id)
  WHERE status IN ('REQUESTED','UNDER_REVIEW','APPROVED','PROCESSING');
-- Rule sanity
ALTER TABLE commission_rules
  ADD CONSTRAINT rule_dates CHECK (effective_to IS NULL OR effective_to > effective_from),
  ADD CONSTRAINT rule_amounts CHECK (coalesce(fixed_minor,0) >= 0 AND coalesce(percent_bps,0) BETWEEN 0 AND 10000);
