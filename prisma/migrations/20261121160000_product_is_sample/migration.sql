-- Quarantine invented demo products. is_sample defaults to false for real data; the rows that
-- the dev seed scripts created are tagged by their data_source marker and flipped to true.
ALTER TABLE "products" ADD COLUMN "is_sample" BOOLEAN NOT NULL DEFAULT false;

UPDATE "products" SET "is_sample" = true WHERE "data_source" LIKE 'DEV SAMPLE%';

CREATE INDEX "products_is_sample_status_enabled_idx" ON "products"("is_sample", "status", "enabled");
