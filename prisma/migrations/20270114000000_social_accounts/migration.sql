-- Phase 18 step 2: social media developer apps and connected accounts (tokens encrypted in Secret).
CREATE TABLE "SocialApp" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "secretId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SocialApp_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SocialApp_platform_key" ON "SocialApp"("platform");
CREATE UNIQUE INDEX "SocialApp_secretId_key" ON "SocialApp"("secretId");
ALTER TABLE "SocialApp" ADD CONSTRAINT "SocialApp_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE "SocialAccount" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "extraRef" TEXT,
    "tokenHint" TEXT NOT NULL,
    "secretId" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SocialAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SocialAccount_secretId_key" ON "SocialAccount"("secretId");
CREATE UNIQUE INDEX "SocialAccount_platform_accountId_key" ON "SocialAccount"("platform", "accountId");
ALTER TABLE "SocialAccount" ADD CONSTRAINT "SocialAccount_secretId_fkey" FOREIGN KEY ("secretId") REFERENCES "Secret"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
