-- Hosting connections (Phase 12 step 11): read-only accounts; tokens live encrypted in "Secret".

-- CreateEnum
CREATE TYPE "HostingProvider" AS ENUM ('VERCEL', 'NETLIFY', 'CLOUDFLARE', 'GITHUB');

-- CreateTable
CREATE TABLE "HostingConnection" (
    "id" TEXT NOT NULL,
    "provider" "HostingProvider" NOT NULL,
    "label" TEXT NOT NULL,
    "accountName" TEXT,
    "tokenHint" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HostingConnection_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "HostingConnection_secretId_key" ON "HostingConnection"("secretId");

-- AddForeignKey
ALTER TABLE "HostingConnection" ADD CONSTRAINT "HostingConnection_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "Website" ADD COLUMN "hostingConnectionId" TEXT;
ALTER TABLE "Website" ADD COLUMN "hostingResourceId" TEXT;
ALTER TABLE "Website" ADD COLUMN "hostingResourceName" TEXT;

-- AddForeignKey
ALTER TABLE "Website" ADD CONSTRAINT "Website_hostingConnectionId_fkey" FOREIGN KEY ("hostingConnectionId") REFERENCES "HostingConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;
