/*
  Warnings:

  - Added the required column `to_hash` to the `notification_logs` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "notification_logs" ADD COLUMN     "to_hash" TEXT NOT NULL;

-- CreateIndex
CREATE INDEX "notification_logs_to_hash_template_key_created_at_idx" ON "notification_logs"("to_hash", "template_key", "created_at");
