-- Phase 13 step 2: apps linked to hosting projects, and deployment history.
CREATE TABLE "DeployLink" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "connectionId" TEXT NOT NULL,
    "resourceId" TEXT NOT NULL,
    "resourceName" TEXT NOT NULL,
    "productionBranch" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeployLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeployLink_appId_key" ON "DeployLink"("appId");
ALTER TABLE "DeployLink" ADD CONSTRAINT "DeployLink_appId_fkey" FOREIGN KEY ("appId") REFERENCES "AppUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DeployLink" ADD CONSTRAINT "DeployLink_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "HostingConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "Deployment" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "target" TEXT NOT NULL,
    "resourceName" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'git',
    "branch" TEXT NOT NULL,
    "commit" TEXT NOT NULL,
    "production" BOOLEAN NOT NULL DEFAULT false,
    "state" TEXT NOT NULL,
    "url" TEXT,
    "providerId" TEXT,
    "message" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    CONSTRAINT "Deployment_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "Deployment_appId_createdAt_idx" ON "Deployment"("appId", "createdAt");
ALTER TABLE "Deployment" ADD CONSTRAINT "Deployment_appId_fkey" FOREIGN KEY ("appId") REFERENCES "AppUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
