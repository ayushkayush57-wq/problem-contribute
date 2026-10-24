-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'FAILED', 'DEAD');

-- CreateEnum
CREATE TYPE "Vertical" AS ENUM ('LOAN', 'INSURANCE', 'OTHER');

-- CreateEnum
CREATE TYPE "PartnerType" AS ENUM ('LENDER', 'INSURER', 'DISTRIBUTOR', 'LEAD_BUYER', 'AFFILIATE_NETWORK', 'SERVICE_PROVIDER');

-- CreateEnum
CREATE TYPE "PartnerStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'SUSPENDED', 'REJECTED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ProductStatus" AS ENUM ('DRAFT', 'IN_REVIEW', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "IntegrationMode" AS ENUM ('SIMULATOR', 'SANDBOX', 'LIVE');

-- CreateTable
CREATE TABLE "background_job_records" (
    "id" UUID NOT NULL,
    "queue" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "dedupe_key" TEXT,
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "run_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_at" TIMESTAMPTZ,
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "background_job_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_categories" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "vertical" "Vertical" NOT NULL,
    "parent_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "attribute_schema" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partners" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "legal_name" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "type" "PartnerType" NOT NULL,
    "status" "PartnerStatus" NOT NULL DEFAULT 'DRAFT',
    "contact_name" TEXT,
    "contact_email" TEXT,
    "contact_phone" TEXT,
    "coverage" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "internal_notes" TEXT,
    "submitted_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "status_reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_contracts" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "reference" TEXT NOT NULL,
    "effective_from" TIMESTAMPTZ NOT NULL,
    "effective_to" TIMESTAMPTZ,
    "terms" JSONB NOT NULL DEFAULT '{}',
    "document_ref" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_contracts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_integrations" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "adapter" TEXT NOT NULL,
    "mode" "IntegrationMode" NOT NULL DEFAULT 'SIMULATOR',
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secret_ref" TEXT,
    "webhook_secret_encrypted" TEXT,
    "activated_by" UUID,
    "activated_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "partner_integrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "products" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category_id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "summary" TEXT,
    "description" TEXT,
    "benefits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "ProductStatus" NOT NULL DEFAULT 'DRAFT',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "data_source" TEXT,
    "last_verified_at" TIMESTAMPTZ,
    "publish_at" TIMESTAMPTZ,
    "published_at" TIMESTAMPTZ,
    "meta_title" TEXT,
    "meta_description" TEXT,
    "faqs" JSONB NOT NULL DEFAULT '[]',
    "disclaimers" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "documents_required" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "partner_apply_url" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "submitted_by" UUID,
    "created_by" UUID NOT NULL,
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_product_details" (
    "product_id" UUID NOT NULL,
    "loan_type" TEXT NOT NULL,
    "min_amount_minor" BIGINT,
    "max_amount_minor" BIGINT,
    "min_rate_bps" INTEGER,
    "max_rate_bps" INTEGER,
    "apr_bps" INTEGER,
    "min_tenure_months" INTEGER,
    "max_tenure_months" INTEGER,
    "processing_fee_bps_min" INTEGER,
    "processing_fee_bps_max" INTEGER,
    "other_charges" TEXT,
    "min_age" INTEGER,
    "max_age" INTEGER,
    "employment_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "min_monthly_income_minor" BIGINT,
    "supported_cities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "repayment_frequency" TEXT,
    "prepayment_terms" TEXT,
    "foreclosure_terms" TEXT,
    "eligibility_notes" TEXT,
    "extra" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "loan_product_details_pkey" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "insurance_product_details" (
    "product_id" UUID NOT NULL,
    "policy_type" TEXT NOT NULL,
    "min_cover_minor" BIGINT,
    "max_cover_minor" BIGINT,
    "min_entry_age" INTEGER,
    "max_entry_age" INTEGER,
    "min_term_years" INTEGER,
    "max_term_years" INTEGER,
    "premium_frequencies" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "premium_note" TEXT,
    "waiting_period_days" INTEGER,
    "copay_percent" INTEGER,
    "deductible_minor" BIGINT,
    "room_rent_limit" TEXT,
    "exclusions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "add_ons" JSONB NOT NULL DEFAULT '[]',
    "claim_process" TEXT,
    "renewal_terms" TEXT,
    "extra" JSONB NOT NULL DEFAULT '{}',

    CONSTRAINT "insurance_product_details_pkey" PRIMARY KEY ("product_id")
);

-- CreateTable
CREATE TABLE "product_attributes" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "value_num" DECIMAL(20,4),
    "value_text" TEXT,
    "value_bool" BOOLEAN,
    "unit" TEXT,
    "source" TEXT,
    "verified_at" TIMESTAMPTZ,

    CONSTRAINT "product_attributes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_revisions" (
    "id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changed_by" UUID NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "product_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_products" (
    "id" UUID NOT NULL,
    "partner_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "daily_cap" INTEGER,
    "terms" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_products_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "background_job_records_status_run_at_idx" ON "background_job_records"("status", "run_at");

-- CreateIndex
CREATE INDEX "background_job_records_queue_status_idx" ON "background_job_records"("queue", "status");

-- CreateIndex
CREATE UNIQUE INDEX "product_categories_key_key" ON "product_categories"("key");

-- CreateIndex
CREATE UNIQUE INDEX "partners_public_id_key" ON "partners"("public_id");

-- CreateIndex
CREATE INDEX "partners_type_status_idx" ON "partners"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "partner_contracts_partner_id_reference_key" ON "partner_contracts"("partner_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "partner_integrations_partner_id_kind_key" ON "partner_integrations"("partner_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "products_public_id_key" ON "products"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "products_slug_key" ON "products"("slug");

-- CreateIndex
CREATE INDEX "products_status_enabled_category_id_idx" ON "products"("status", "enabled", "category_id");

-- CreateIndex
CREATE INDEX "products_partner_id_idx" ON "products"("partner_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_attributes_product_id_key_key" ON "product_attributes"("product_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "product_revisions_product_id_version_key" ON "product_revisions"("product_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "partner_products_partner_id_product_id_key" ON "partner_products"("partner_id", "product_id");

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_contracts" ADD CONSTRAINT "partner_contracts_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_integrations" ADD CONSTRAINT "partner_integrations_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_product_details" ADD CONSTRAINT "loan_product_details_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insurance_product_details" ADD CONSTRAINT "insurance_product_details_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_attributes" ADD CONSTRAINT "product_attributes_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_revisions" ADD CONSTRAINT "product_revisions_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_products" ADD CONSTRAINT "partner_products_partner_id_fkey" FOREIGN KEY ("partner_id") REFERENCES "partners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_products" ADD CONSTRAINT "partner_products_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One live job per (queue, dedupe_key)
CREATE UNIQUE INDEX job_dedupe_live ON background_job_records (queue, dedupe_key)
  WHERE dedupe_key IS NOT NULL AND status IN ('PENDING','RUNNING','FAILED');

-- Sanity constraints on catalog numbers
ALTER TABLE loan_product_details
  ADD CONSTRAINT loan_amount_range CHECK (min_amount_minor IS NULL OR max_amount_minor IS NULL OR min_amount_minor <= max_amount_minor),
  ADD CONSTRAINT loan_rate_range CHECK (min_rate_bps IS NULL OR max_rate_bps IS NULL OR min_rate_bps <= max_rate_bps),
  ADD CONSTRAINT loan_tenure_range CHECK (min_tenure_months IS NULL OR max_tenure_months IS NULL OR min_tenure_months <= max_tenure_months),
  ADD CONSTRAINT loan_nonneg CHECK (coalesce(min_amount_minor,0) >= 0 AND coalesce(min_rate_bps,0) >= 0);
ALTER TABLE insurance_product_details
  ADD CONSTRAINT ins_cover_range CHECK (min_cover_minor IS NULL OR max_cover_minor IS NULL OR min_cover_minor <= max_cover_minor),
  ADD CONSTRAINT ins_copay_pct CHECK (copay_percent IS NULL OR copay_percent BETWEEN 0 AND 100);
