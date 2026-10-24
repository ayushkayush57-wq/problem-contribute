-- CreateEnum
CREATE TYPE "PublisherType" AS ENUM ('AFFILIATE', 'INFLUENCER');

-- CreateEnum
CREATE TYPE "PublisherStatus" AS ENUM ('REGISTERED', 'VERIFICATION_PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'ACTIVE', 'SUSPENDED', 'TERMINATED');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "ConversionType" AS ENUM ('LEAD', 'QUALIFIED_LEAD', 'APPLICATION', 'PARTNER_CONFIRMED', 'DISBURSED_OR_ISSUED');

-- CreateEnum
CREATE TYPE "ClickClass" AS ENUM ('VALID', 'SUSPECTED_BOT');

-- CreateEnum
CREATE TYPE "ConversionStatus" AS ENUM ('VALID', 'REJECTED', 'REVERSED');

-- CreateTable
CREATE TABLE "publishers" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "type" "PublisherType" NOT NULL,
    "status" "PublisherStatus" NOT NULL DEFAULT 'VERIFICATION_PENDING',
    "display_name" TEXT NOT NULL,
    "legal_name" TEXT,
    "org_type" TEXT,
    "website" TEXT,
    "social_profiles" JSONB NOT NULL DEFAULT '[]',
    "traffic_sources" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "promo_methods" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "content_category" TEXT,
    "phone_hash" TEXT,
    "email_hash" TEXT,
    "terms_version" TEXT NOT NULL,
    "terms_accepted_at" TIMESTAMPTZ NOT NULL,
    "status_reason" TEXT,
    "reviewed_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "publishers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "publisher_verifications" (
    "id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reference" TEXT,
    "notes" TEXT,
    "reviewed_by" UUID,
    "reviewed_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "publisher_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "category_id" UUID,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "owner_id" UUID NOT NULL,
    "starts_at" TIMESTAMPTZ NOT NULL,
    "ends_at" TIMESTAMPTZ NOT NULL,
    "geo" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "audience" TEXT,
    "requires_content_approval" BOOLEAN NOT NULL DEFAULT false,
    "attribution_window_days" INTEGER NOT NULL DEFAULT 30,
    "attribution_model" TEXT NOT NULL DEFAULT 'LAST_TOUCH',
    "qualifying_event" "ConversionType" NOT NULL DEFAULT 'PARTNER_CONFIRMED',
    "budget_minor" BIGINT,
    "committed_minor" BIGINT NOT NULL DEFAULT 0,
    "max_conversions" INTEGER,
    "daily_conversion_cap" INTEGER,
    "conversions_used" INTEGER NOT NULL DEFAULT 0,
    "promo_terms" TEXT,
    "compliance_notes" TEXT,
    "submitted_by" UUID,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_products" (
    "campaign_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,

    CONSTRAINT "campaign_products_pkey" PRIMARY KEY ("campaign_id","product_id")
);

-- CreateTable
CREATE TABLE "campaign_landing_pages" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "label" TEXT NOT NULL,

    CONSTRAINT "campaign_landing_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_creatives" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "campaign_creatives_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_participants" (
    "id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "pitch" TEXT,
    "terms" JSONB NOT NULL DEFAULT '{}',
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_participants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "content_submissions" (
    "id" UUID NOT NULL,
    "participant_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content_ref" TEXT NOT NULL,
    "disclosure_included" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "review_notes" TEXT,
    "reviewed_by" UUID,
    "published_url" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "content_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tracking_links" (
    "id" UUID NOT NULL,
    "public_code" TEXT NOT NULL,
    "participant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "product_id" UUID,
    "landing_page_id" UUID NOT NULL,
    "utm" JSONB NOT NULL DEFAULT '{}',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "expires_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tracking_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_codes" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "participant_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "promo_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "click_events" (
    "id" BIGSERIAL NOT NULL,
    "public_click_id" TEXT NOT NULL,
    "link_id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_hash" TEXT,
    "ua_hash" TEXT,
    "referrer_host" TEXT,
    "klass" "ClickClass" NOT NULL DEFAULT 'VALID',
    "reason" TEXT,
    "visitor_id" TEXT,

    CONSTRAINT "click_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attribution_records" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "link_id" UUID,
    "publisher_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "click_id" TEXT,
    "method" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "fraud_flag" TEXT,
    "evidence" JSONB NOT NULL,
    "attributed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attribution_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conversion_events" (
    "id" UUID NOT NULL,
    "lead_id" UUID NOT NULL,
    "publisher_id" UUID NOT NULL,
    "campaign_id" UUID NOT NULL,
    "type" "ConversionType" NOT NULL,
    "status" "ConversionStatus" NOT NULL DEFAULT 'VALID',
    "reason" TEXT,
    "source" TEXT NOT NULL,
    "external_ref" TEXT NOT NULL,
    "is_qualifying" BOOLEAN NOT NULL DEFAULT false,
    "occurred_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversed_at" TIMESTAMPTZ,
    "reversed_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conversion_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "publishers_public_id_key" ON "publishers"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "publishers_user_id_key" ON "publishers"("user_id");

-- CreateIndex
CREATE INDEX "publishers_type_status_idx" ON "publishers"("type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "publisher_verifications_publisher_id_kind_key" ON "publisher_verifications"("publisher_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_public_id_key" ON "campaigns"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_code_key" ON "campaigns"("code");

-- CreateIndex
CREATE INDEX "campaigns_status_starts_at_idx" ON "campaigns"("status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_landing_pages_campaign_id_path_key" ON "campaign_landing_pages"("campaign_id", "path");

-- CreateIndex
CREATE INDEX "campaign_participants_publisher_id_status_idx" ON "campaign_participants"("publisher_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_participants_campaign_id_publisher_id_key" ON "campaign_participants"("campaign_id", "publisher_id");

-- CreateIndex
CREATE INDEX "content_submissions_participant_id_status_idx" ON "content_submissions"("participant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "tracking_links_public_code_key" ON "tracking_links"("public_code");

-- CreateIndex
CREATE INDEX "tracking_links_publisher_id_idx" ON "tracking_links"("publisher_id");

-- CreateIndex
CREATE INDEX "tracking_links_campaign_id_idx" ON "tracking_links"("campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "promo_codes_code_key" ON "promo_codes"("code");

-- CreateIndex
CREATE UNIQUE INDEX "click_events_public_click_id_key" ON "click_events"("public_click_id");

-- CreateIndex
CREATE INDEX "click_events_link_id_occurred_at_idx" ON "click_events"("link_id", "occurred_at");

-- CreateIndex
CREATE INDEX "click_events_publisher_id_occurred_at_idx" ON "click_events"("publisher_id", "occurred_at");

-- CreateIndex
CREATE INDEX "click_events_campaign_id_occurred_at_idx" ON "click_events"("campaign_id", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "attribution_records_lead_id_key" ON "attribution_records"("lead_id");

-- CreateIndex
CREATE INDEX "attribution_records_publisher_id_attributed_at_idx" ON "attribution_records"("publisher_id", "attributed_at");

-- CreateIndex
CREATE INDEX "attribution_records_campaign_id_idx" ON "attribution_records"("campaign_id");

-- CreateIndex
CREATE INDEX "conversion_events_publisher_id_occurred_at_idx" ON "conversion_events"("publisher_id", "occurred_at");

-- CreateIndex
CREATE INDEX "conversion_events_campaign_id_type_occurred_at_idx" ON "conversion_events"("campaign_id", "type", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "conversion_events_lead_id_type_key" ON "conversion_events"("lead_id", "type");

-- CreateIndex
CREATE UNIQUE INDEX "conversion_events_source_external_ref_key" ON "conversion_events"("source", "external_ref");

-- AddForeignKey
ALTER TABLE "publishers" ADD CONSTRAINT "publishers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "publisher_verifications" ADD CONSTRAINT "publisher_verifications_publisher_id_fkey" FOREIGN KEY ("publisher_id") REFERENCES "publishers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_products" ADD CONSTRAINT "campaign_products_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_landing_pages" ADD CONSTRAINT "campaign_landing_pages_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_creatives" ADD CONSTRAINT "campaign_creatives_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_participants" ADD CONSTRAINT "campaign_participants_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_participants" ADD CONSTRAINT "campaign_participants_publisher_id_fkey" FOREIGN KEY ("publisher_id") REFERENCES "publishers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "content_submissions" ADD CONSTRAINT "content_submissions_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "campaign_participants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "campaign_participants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_publisher_id_fkey" FOREIGN KEY ("publisher_id") REFERENCES "publishers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tracking_links" ADD CONSTRAINT "tracking_links_landing_page_id_fkey" FOREIGN KEY ("landing_page_id") REFERENCES "campaign_landing_pages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_participant_id_fkey" FOREIGN KEY ("participant_id") REFERENCES "campaign_participants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "click_events" ADD CONSTRAINT "click_events_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "tracking_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribution_records" ADD CONSTRAINT "attribution_records_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribution_records" ADD CONSTRAINT "attribution_records_link_id_fkey" FOREIGN KEY ("link_id") REFERENCES "tracking_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversion_events" ADD CONSTRAINT "conversion_events_lead_id_fkey" FOREIGN KEY ("lead_id") REFERENCES "leads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversion_events" ADD CONSTRAINT "conversion_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Destinations are internal paths only: no scheme, no host, no protocol-relative or backslash tricks.
ALTER TABLE campaign_landing_pages ADD CONSTRAINT landing_path_internal
  CHECK (path ~ '^/[A-Za-z0-9\-._~/%]*$' AND path !~ '//' AND position('..' in path) = 0);
ALTER TABLE campaigns
  ADD CONSTRAINT campaign_dates CHECK (ends_at > starts_at),
  ADD CONSTRAINT campaign_window CHECK (attribution_window_days BETWEEN 1 AND 365),
  ADD CONSTRAINT campaign_caps CHECK ((max_conversions IS NULL OR max_conversions > 0) AND (daily_conversion_cap IS NULL OR daily_conversion_cap > 0) AND (budget_minor IS NULL OR budget_minor >= 0)),
  ADD CONSTRAINT campaign_used_nonneg CHECK (conversions_used >= 0);
-- Evidence of what was clicked can never be edited.
CREATE TRIGGER click_events_append_only BEFORE UPDATE OR DELETE ON click_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER attribution_records_append_only BEFORE UPDATE OR DELETE ON attribution_records
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
