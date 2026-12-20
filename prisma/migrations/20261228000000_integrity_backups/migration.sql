-- File integrity baselines and backup locations (Phase 12 step 12). New tables only.

-- CreateTable
CREATE TABLE "FileBaseline" (
    "projectId" TEXT NOT NULL,
    "manifest" BYTEA NOT NULL,
    "files" INTEGER NOT NULL,
    "bytes" BIGINT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FileBaseline_pkey" PRIMARY KEY ("projectId")
);

-- CreateTable
CREATE TABLE "BackupLocation" (
    "projectId" TEXT NOT NULL,
    "folder" TEXT NOT NULL,
    "maxAgeHours" INTEGER NOT NULL DEFAULT 24,
    "seen" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BackupLocation_pkey" PRIMARY KEY ("projectId")
);

-- AddForeignKey
ALTER TABLE "FileBaseline" ADD CONSTRAINT "FileBaseline_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackupLocation" ADD CONSTRAINT "BackupLocation_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
