-- Phase 18 step 6a: website marketing checks (search engines and sharing previews), kept as history.
CREATE TABLE "MarketingCheck" (
    "id" TEXT NOT NULL,
    "websiteId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "passed" INTEGER NOT NULL,
    "warnings" INTEGER NOT NULL,
    "problems" INTEGER NOT NULL,
    "items" JSONB NOT NULL,
    "preview" JSONB,
    "error" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MarketingCheck_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "MarketingCheck_websiteId_createdAt_idx" ON "MarketingCheck"("websiteId", "createdAt");
