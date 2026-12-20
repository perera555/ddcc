-- Website checks (Phase 12 step 5) are stored as security scans of a website.
-- Only adds a nullable column, an index and a foreign key: existing data is untouched.

-- AlterTable
ALTER TABLE "SecurityScan" ADD COLUMN "websiteId" TEXT;

-- CreateIndex
CREATE INDEX "SecurityScan_websiteId_kind_startedAt_idx" ON "SecurityScan"("websiteId", "kind", "startedAt");

-- AddForeignKey
ALTER TABLE "SecurityScan" ADD CONSTRAINT "SecurityScan_websiteId_fkey" FOREIGN KEY ("websiteId") REFERENCES "Website"("id") ON DELETE CASCADE ON UPDATE CASCADE;
