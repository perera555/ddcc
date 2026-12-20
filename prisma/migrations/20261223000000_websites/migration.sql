-- Websites registry (Phase 12 step 4). Only adds a new table: existing data is untouched.

-- CreateEnum
CREATE TYPE "SiteEnvironment" AS ENUM ('PRODUCTION', 'STAGING', 'DEVELOPMENT', 'OTHER');

-- CreateTable
CREATE TABLE "Website" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "environment" "SiteEnvironment" NOT NULL DEFAULT 'PRODUCTION',
    "hosting" TEXT,
    "projectId" TEXT,
    "notes" TEXT,
    "ownershipConfirmedAt" TIMESTAMP(3) NOT NULL,
    "ownershipConfirmedById" TEXT,
    "createdById" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Website_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Website_url_key" ON "Website"("url");

-- CreateIndex
CREATE INDEX "Website_domain_idx" ON "Website"("domain");

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;
