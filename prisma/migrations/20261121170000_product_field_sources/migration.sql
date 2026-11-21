-- Per-field provenance (source url, fact name, year) for the completeness engine.
-- JSONB with colon-style keys (fees:minRateBps); GIN so "which products cite this url" stays fast.
ALTER TABLE "products" ADD COLUMN "field_sources" JSONB NOT NULL DEFAULT '{}';
CREATE INDEX "products_field_sources_idx" ON "products" USING GIN ("field_sources");
