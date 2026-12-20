-- Security alerts (Phase 12 step 7) reuse the Notification table.
-- Only adds two nullable columns and an index: existing data is untouched.

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN "source" TEXT;
ALTER TABLE "Notification" ADD COLUMN "dedupeKey" TEXT;

-- CreateIndex
CREATE INDEX "Notification_dedupeKey_idx" ON "Notification"("dedupeKey");
