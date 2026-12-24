-- Phase 13 step 4: the administrator's own servers (SSH) and apps linked to a folder on one.
CREATE TABLE "DeployServer" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 22,
    "username" TEXT NOT NULL,
    "hostKeyType" TEXT NOT NULL,
    "hostKeyFingerprint" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "keyFingerprint" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DeployServer_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "DeployServer_secretId_key" ON "DeployServer"("secretId");
ALTER TABLE "DeployServer" ADD CONSTRAINT "DeployServer_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ServerDeployLink" (
    "id" TEXT NOT NULL,
    "appId" TEXT NOT NULL,
    "serverId" TEXT NOT NULL,
    "remotePath" TEXT NOT NULL,
    "afterCommand" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ServerDeployLink_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ServerDeployLink_appId_key" ON "ServerDeployLink"("appId");
ALTER TABLE "ServerDeployLink" ADD CONSTRAINT "ServerDeployLink_appId_fkey" FOREIGN KEY ("appId") REFERENCES "AppUnit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ServerDeployLink" ADD CONSTRAINT "ServerDeployLink_serverId_fkey" FOREIGN KEY ("serverId") REFERENCES "DeployServer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
