-- CreateTable
CREATE TABLE "analytics_daily" (
    "id" BIGSERIAL NOT NULL,
    "day" DATE NOT NULL,
    "metric" TEXT NOT NULL,
    "dim1" TEXT NOT NULL DEFAULT '',
    "dim2" TEXT NOT NULL DEFAULT '',
    "value" BIGINT NOT NULL,

    CONSTRAINT "analytics_daily_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analytics_daily_metric_day_idx" ON "analytics_daily"("metric", "day");

-- CreateIndex
CREATE UNIQUE INDEX "analytics_daily_day_metric_dim1_dim2_key" ON "analytics_daily"("day", "metric", "dim1", "dim2");
