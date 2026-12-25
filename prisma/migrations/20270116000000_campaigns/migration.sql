-- Phase 18 step 4: campaigns, free promotion for chosen customers, paid boosts you run yourself.
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "goal" TEXT,
    "websiteUrl" TEXT,
    "startsOn" TEXT,
    "endsOn" TEXT,
    "budgetPlanned" DECIMAL(12,2),
    "currency" TEXT,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "SocialPost" ADD COLUMN "campaignId" TEXT;
ALTER TABLE "SocialPost" ADD CONSTRAINT "SocialPost_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE "PromotionGrant" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "perMonth" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "note" TEXT,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PromotionGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PromotionGrant_userId_key" ON "PromotionGrant"("userId");
ALTER TABLE "PromotionGrant" ADD CONSTRAINT "PromotionGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE TABLE "PromotionRequest" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "postId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PromotionRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PromotionRequest_userId_month_idx" ON "PromotionRequest"("userId", "month");
ALTER TABLE "PromotionRequest" ADD CONSTRAINT "PromotionRequest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromotionRequest" ADD CONSTRAINT "PromotionRequest_postId_fkey" FOREIGN KEY ("postId") REFERENCES "SocialPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE TABLE "AdBoost" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT,
    "platform" TEXT NOT NULL,
    "what" TEXT NOT NULL,
    "budget" DECIMAL(12,2) NOT NULL,
    "currency" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "audience" TEXT,
    "status" TEXT NOT NULL DEFAULT 'planned',
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "spent" DECIMAL(12,2),
    "results" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdBoost_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "AdBoost" ADD CONSTRAINT "AdBoost_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
