-- CreateEnum
CREATE TYPE "PayoutDisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'UPHELD', 'REJECTED', 'WITHDRAWN');

-- AlterTable
ALTER TABLE "apply_clicks" ADD COLUMN     "conversion_amount_minor" BIGINT,
ADD COLUMN     "reversed_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "payout_disputes" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "publisher_id" UUID NOT NULL,
    "payout_request_id" UUID,
    "subject" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "claimed_amount_minor" BIGINT,
    "status" "PayoutDisputeStatus" NOT NULL DEFAULT 'OPEN',
    "resolution" TEXT,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ,
    "adjustment_ref" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "payout_disputes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payout_disputes_public_id_key" ON "payout_disputes"("public_id");

-- CreateIndex
CREATE INDEX "payout_disputes_status_created_at_idx" ON "payout_disputes"("status", "created_at");

-- CreateIndex
CREATE INDEX "payout_disputes_publisher_id_created_at_idx" ON "payout_disputes"("publisher_id", "created_at");

