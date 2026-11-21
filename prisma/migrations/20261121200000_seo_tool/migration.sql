-- CreateTable
CREATE TABLE "seo_pages" (
    "id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_key" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 3,
    "owner_id" UUID,
    "source" TEXT NOT NULL DEFAULT 'sitemap',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_crawled_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_pages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_crawls" (
    "id" BIGSERIAL NOT NULL,
    "page_id" UUID NOT NULL,
    "status_code" INTEGER,
    "redirect_to" TEXT,
    "redirect_hops" INTEGER NOT NULL DEFAULT 0,
    "ms" INTEGER,
    "title" TEXT,
    "meta_description" TEXT,
    "h1_count" INTEGER,
    "h1" TEXT,
    "word_count" INTEGER,
    "canonical" TEXT,
    "robots" TEXT,
    "links" JSONB NOT NULL DEFAULT '[]',
    "empty_shell" BOOLEAN NOT NULL DEFAULT false,
    "error" TEXT,
    "crawled_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_crawls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_issues" (
    "id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "detail" TEXT NOT NULL,
    "first_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMPTZ,
    "dismissed_at" TIMESTAMPTZ,
    "dismissed_by" UUID,
    "dismissed_reason" TEXT,

    CONSTRAINT "seo_issues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_link_checks" (
    "url" TEXT NOT NULL,
    "status" INTEGER,
    "error" TEXT,
    "checked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_link_checks_pkey" PRIMARY KEY ("url")
);

-- CreateTable
CREATE TABLE "seo_annotations" (
    "id" UUID NOT NULL,
    "at" TIMESTAMPTZ NOT NULL,
    "note" TEXT NOT NULL,
    "created_by" UUID,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_annotations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_alerts" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "page_id" UUID,
    "detail" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dismissed_at" TIMESTAMPTZ,
    "dismissed_by" UUID,
    "dismissed_reason" TEXT,

    CONSTRAINT "seo_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_suggestions" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "target_url" TEXT,
    "current" TEXT,
    "proposed" TEXT NOT NULL,
    "anchor" TEXT,
    "destination" TEXT,
    "reason" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_keywords" (
    "id" UUID NOT NULL,
    "term" TEXT NOT NULL,
    "page_url" TEXT,
    "is_focus" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_keywords_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_competitors" (
    "id" UUID NOT NULL,
    "topic" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "our_url" TEXT,
    "last_fetched_at" TIMESTAMPTZ,
    "title" TEXT,
    "h1" TEXT,
    "word_count" INTEGER,
    "error" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_competitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_pagespeed" (
    "id" BIGSERIAL NOT NULL,
    "url" TEXT NOT NULL,
    "template" TEXT NOT NULL,
    "strategy" TEXT NOT NULL,
    "perf_score" INTEGER,
    "lcp_ms" INTEGER,
    "cls" DOUBLE PRECISION,
    "tbt_ms" INTEGER,
    "error" TEXT,
    "fetched_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "seo_pagespeed_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "seo_job_runs" (
    "id" UUID NOT NULL,
    "job" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "result" JSONB,
    "started_by" UUID,

    CONSTRAINT "seo_job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "seo_pages_url_key" ON "seo_pages"("url");

-- CreateIndex
CREATE INDEX "seo_pages_entity_type_idx" ON "seo_pages"("entity_type");

-- CreateIndex
CREATE INDEX "seo_crawls_page_id_crawled_at_idx" ON "seo_crawls"("page_id", "crawled_at");

-- CreateIndex
CREATE INDEX "seo_issues_severity_resolved_at_idx" ON "seo_issues"("severity", "resolved_at");

-- CreateIndex
CREATE UNIQUE INDEX "seo_issues_page_id_code_key" ON "seo_issues"("page_id", "code");

-- CreateIndex
CREATE INDEX "seo_annotations_at_idx" ON "seo_annotations"("at");

-- CreateIndex
CREATE INDEX "seo_alerts_dismissed_at_created_at_idx" ON "seo_alerts"("dismissed_at", "created_at");

-- CreateIndex
CREATE INDEX "seo_suggestions_status_created_at_idx" ON "seo_suggestions"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "seo_keywords_term_page_url_key" ON "seo_keywords"("term", "page_url");

-- CreateIndex
CREATE UNIQUE INDEX "seo_competitors_url_key" ON "seo_competitors"("url");

-- CreateIndex
CREATE INDEX "seo_pagespeed_template_fetched_at_idx" ON "seo_pagespeed"("template", "fetched_at");

-- CreateIndex
CREATE INDEX "seo_job_runs_job_started_at_idx" ON "seo_job_runs"("job", "started_at");

-- AddForeignKey
ALTER TABLE "seo_crawls" ADD CONSTRAINT "seo_crawls_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "seo_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seo_issues" ADD CONSTRAINT "seo_issues_page_id_fkey" FOREIGN KEY ("page_id") REFERENCES "seo_pages"("id") ON DELETE CASCADE ON UPDATE CASCADE;

