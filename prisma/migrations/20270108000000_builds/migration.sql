-- Phase 10 step 2: build history.
CREATE TABLE "Build" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "command" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "exitCode" INTEGER,
    "log" TEXT,
    "outputPath" TEXT,
    "artifacts" JSONB,
    "bytes" BIGINT NOT NULL DEFAULT 0,
    "message" TEXT,
    "createdById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "Build_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Build_appId_startedAt_idx" ON "Build"("appId", "startedAt");
ALTER TABLE "Build" ADD CONSTRAINT "Build_appId_fkey" FOREIGN KEY ("appId") REFERENCES "AppUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
