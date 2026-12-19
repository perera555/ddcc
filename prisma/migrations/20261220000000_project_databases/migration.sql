-- CreateEnum
CREATE TYPE "DatabaseKind" AS ENUM ('LOCAL', 'EXTERNAL');

-- CreateTable
CREATE TABLE "ProjectDatabase" (
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "kind" "DatabaseKind" NOT NULL DEFAULT 'LOCAL',
    "label" TEXT NOT NULL,
    "host" TEXT,
    "port" INTEGER,
    "database" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "sslMode" TEXT,
    "createdById" TEXT,
    "lastCheckedAt" TIMESTAMP(3),
    "lastCheckOk" BOOLEAN,
    "lastCheckMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectDatabase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDatabase_secretId_key" ON "ProjectDatabase"("secretId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectDatabase_kind_host_port_database_key" ON "ProjectDatabase"("kind", "host", "port", "database");

-- Local databases have no host/port stored (NULLs never clash in a unique index), so names must be unique separately.
CREATE UNIQUE INDEX "ProjectDatabase_local_name" ON "ProjectDatabase"("database") WHERE "kind" = 'LOCAL';

-- AddForeignKey
ALTER TABLE "ProjectDatabase" ADD CONSTRAINT "ProjectDatabase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDatabase" ADD CONSTRAINT "ProjectDatabase_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
