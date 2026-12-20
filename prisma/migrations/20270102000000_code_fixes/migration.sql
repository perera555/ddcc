-- Phase 4 step 5: code fixes applied after approval, with a backup for undo.
CREATE TABLE "CodeFix" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "appId" TEXT NOT NULL,
  "appName" TEXT NOT NULL,
  "check" TEXT NOT NULL,
  "path" TEXT NOT NULL,
  "file" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "created" BOOLEAN NOT NULL DEFAULT false,
  "beforeSha" TEXT NOT NULL,
  "afterSha" TEXT NOT NULL,
  "backupPath" TEXT,
  "appliedById" TEXT NOT NULL,
  "appliedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "undoneAt" TIMESTAMP(3),
  "undoneById" TEXT,
  CONSTRAINT "CodeFix_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CodeFix_projectId_appliedAt_idx" ON "CodeFix"("projectId", "appliedAt");
