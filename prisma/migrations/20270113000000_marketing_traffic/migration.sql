-- Phase 18 step 1: sources of real visitor numbers (access log, Plausible, Matomo).
CREATE TABLE "TrafficSource" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "baseUrl" TEXT,
    "siteRef" TEXT,
    "logPath" TEXT,
    "tokenHint" TEXT,
    "secretId" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "TrafficSource_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TrafficSource_secretId_key" ON "TrafficSource"("secretId");
ALTER TABLE "TrafficSource" ADD CONSTRAINT "TrafficSource_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
