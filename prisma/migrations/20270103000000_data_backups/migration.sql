-- Phase 16 step 1: history of backups DDCC made.
CREATE TABLE "DataBackup" (
  "id" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "size" DOUBLE PRECISION NOT NULL DEFAULT 0,
  "sha256" TEXT NOT NULL DEFAULT '',
  "encryption" TEXT NOT NULL,
  "ok" BOOLEAN NOT NULL,
  "error" TEXT,
  "verifiedAt" TIMESTAMP(3),
  "verifyOk" BOOLEAN,
  "counts" JSONB,
  "createdById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DataBackup_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DataBackup_kind_createdAt_idx" ON "DataBackup"("kind", "createdAt");
